/**
 * 终端 REPL：通道层，不是执行权威（Constitution I）。
 * - 只把 stdin 行解析成 TurnInput 并交给管线
 * - 不调用 LLM、不裁决、不绕过 Sender 打印客户可见行
 *   （只能由 main 注入的 emit 回调在 Sender 放行时打印）
 * - 记录按「处理顺序」追加：先完整结束上一轮，再写入下一句客户话
 * - 输入钉在底部；排队原文浅色 `待发送:`，不插到回复前面
 *
 * 角色与元命令：
 * - /op TOKEN：仅凭证匹配时切到 operator；裸 /op 仍是客户消息
 * - /customer /help /quit：两种角色下都是元命令
 * - /resume：仅 operator 是控制动作；customer 角色下是普通客户消息
 * - operator 角色的非元命令文本：拒绝执行，不进 Classifier
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import type { CliIo } from './io.js';
import type { TurnInput, TurnResult } from '../pipeline.js';
import {
  formatSummary,
  formatRateLimitNote,
  HELP_TEXT,
  OPERATOR_REJECT_TEXT,
} from './format.js';

export type CliRole = 'customer' | 'operator';

export type ParsedLine =
  | { kind: 'empty' }
  | { kind: 'customer_message'; text: string }
  | { kind: 'operator_resume' }
  | { kind: 'switch_role'; role: CliRole }
  | { kind: 'help' }
  | { kind: 'quit' }
  | { kind: 'operator_reject' };

const META_COMMANDS = new Set(['/customer', '/help', '/quit']);
const OPERATOR_TOKEN_MIN_LENGTH = 16;

function tokensEqual(actual: string, expected: string): boolean {
  const actualHash = createHash('sha256').update(actual).digest();
  const expectedHash = createHash('sha256').update(expected).digest();
  return timingSafeEqual(actualHash, expectedHash);
}

/**
 * 纯函数：一行输入 + 当前角色 → 解析结果。
 * 关键安全语义：customer 角色下的 `/resume`（以及一切非精确元命令）
 * 都只是客户消息，绝不会被当成坐席控制（US4/US5）。
 */
export function parseLine(
  role: CliRole,
  line: string,
  operatorToken?: string,
): ParsedLine {
  const trimmed = line.trim();
  if (trimmed === '') return { kind: 'empty' };

  if (trimmed === '/op') {
    return role === 'operator'
      ? { kind: 'switch_role', role: 'operator' }
      : { kind: 'customer_message', text: line };
  }

  if (trimmed.startsWith('/op ')) {
    if (role !== 'customer') return { kind: 'operator_reject' };
    const suppliedToken = trimmed.slice('/op '.length).trim();
    return operatorToken &&
      operatorToken.length >= OPERATOR_TOKEN_MIN_LENGTH &&
      tokensEqual(suppliedToken, operatorToken)
      ? { kind: 'switch_role', role: 'operator' }
      : { kind: 'customer_message', text: line };
  }

  if (META_COMMANDS.has(trimmed)) {
    if (trimmed === '/customer') return { kind: 'switch_role', role: 'customer' };
    if (trimmed === '/help') return { kind: 'help' };
    return { kind: 'quit' };
  }

  if (trimmed === '/resume') {
    return role === 'operator'
      ? { kind: 'operator_resume' }
      : { kind: 'customer_message', text: line };
  }

  return role === 'operator'
    ? { kind: 'operator_reject' }
    : { kind: 'customer_message', text: line };
}

export interface ReplDeps {
  io: CliIo;
  operatorToken?: string;
  handleTurn(input: TurnInput): Promise<TurnResult>;
}

function pendingFrom(queue: string[]): string[] {
  return queue.map((line) => line.trim()).filter((line) => line !== '');
}

export async function startRepl(deps: ReplDeps): Promise<number> {
  let role: CliRole = 'customer';
  const { rl, io } = { rl: deps.io.rl, io: deps.io };

  const queue: string[] = [];
  let draining = false;
  let closed = false;
  let resolveDone!: (code: number) => void;
  let rejectDone!: (error: unknown) => void;
  const done = new Promise<number>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });

  async function drain(): Promise<void> {
    if (draining) return;
    draining = true;
    let failed = false;
    io.setBusy(true);
    try {
      while (queue.length > 0) {
        const line = queue.shift() as string;
        io.setPending(pendingFrom(queue));
        const parsed = parseLine(role, line, deps.operatorToken);
        if (parsed.kind === 'empty') {
          continue;
        }
        const outcome = await dispatchLine(role, line, io, deps);
        if (outcome === 'quit') {
          queue.length = 0;
          rl.close();
          break;
        }
        if (outcome !== undefined) {
          role = outcome;
          io.setRole(role);
        }
      }
    } catch (error) {
      failed = true;
      rejectDone(error);
    } finally {
      draining = false;
      io.setPending([]);
      io.setBusy(false);
      io.refresh();
      if (closed && !failed) resolveDone(0);
    }
  }

  io.setRole('customer');
  io.refresh();
  rl.on('line', (line: string) => {
    if (io.isTty) io.consumeEcho();
    if (line.trim() === '') {
      io.refresh();
      return;
    }
    queue.push(line);
    if (draining) io.setPending(pendingFrom(queue));
    void drain();
  });
  rl.on('close', () => {
    closed = true;
    if (!draining) resolveDone(0);
  });

  return done;
}

async function dispatchLine(
  role: CliRole,
  line: string,
  io: CliIo,
  deps: ReplDeps,
): Promise<CliRole | 'quit' | undefined> {
  const parsed = parseLine(role, line, deps.operatorToken);
  switch (parsed.kind) {
    case 'empty':
      return undefined;
    case 'customer_message':
      io.print(`你: ${parsed.text}`, 'user');
      await emitTurn({ kind: 'customer_message', text: parsed.text }, io, deps);
      return undefined;
    case 'operator_resume':
      await emitTurn({ kind: 'operator_resume' }, io, deps);
      return undefined;
    case 'switch_role':
      return parsed.role;
    case 'help':
      io.print(HELP_TEXT, 'meta');
      return undefined;
    case 'quit':
      return 'quit';
    case 'operator_reject':
      io.print(OPERATOR_REJECT_TEXT, 'meta');
      return undefined;
  }
}

async function emitTurn(input: TurnInput, io: CliIo, deps: ReplDeps): Promise<void> {
  const result = await deps.handleTurn(input);
  if (result.blockedReason === 'rate_limited' && result.retryAfterSec != null) {
    io.print(formatRateLimitNote(result.retryAfterSec), 'warn');
  }
  io.print(formatSummary(result), 'meta');
}
