/**
 * 终端 REPL：通道层，不是执行权威（Constitution I）。
 * - 只把 stdin 行解析成 TurnInput 并交给管线
 * - 不调用 LLM、不裁决、不绕过 Sender 打印 `agent:`（客户可见行
 *   只能由 main 注入的 emit 回调在 Sender 放行时打印）
 *
 * 角色与元命令（contracts/cli.md）：
 * - /op /customer /help /quit：两种角色下都是元命令
 * - /resume：仅 operator 是控制动作；customer 角色下是普通客户消息（FR-014/FR-015）
 * - operator 角色的非元命令文本：拒绝执行，不进 Classifier
 */

import * as readline from 'node:readline';
import type { TurnInput, TurnResult } from '../pipeline.js';
import { formatSummary, HELP_TEXT, OPERATOR_REJECT_TEXT } from './format.js';

export type CliRole = 'customer' | 'operator';

export type ParsedLine =
  | { kind: 'empty' }
  | { kind: 'customer_message'; text: string }
  | { kind: 'operator_resume' }
  | { kind: 'switch_role'; role: CliRole }
  | { kind: 'help' }
  | { kind: 'quit' }
  | { kind: 'operator_reject' };

const META_COMMANDS = new Set(['/op', '/customer', '/help', '/quit']);

/**
 * 纯函数：一行输入 + 当前角色 → 解析结果。
 * 关键安全语义：customer 角色下的 `/resume`（以及一切非精确元命令）
 * 都只是客户消息，绝不会被当成坐席控制（US4/US5）。
 */
export function parseLine(role: CliRole, line: string): ParsedLine {
  const trimmed = line.trim();
  if (trimmed === '') return { kind: 'empty' };

  // 精确元命令（两种角色都生效）
  if (META_COMMANDS.has(trimmed)) {
    if (trimmed === '/op') return { kind: 'switch_role', role: 'operator' };
    if (trimmed === '/customer') return { kind: 'switch_role', role: 'customer' };
    if (trimmed === '/help') return { kind: 'help' };
    return { kind: 'quit' };
  }

  if (trimmed === '/resume') {
    // 仅坐席控制路径；customer 角色下当客户消息（含字面 /resume）
    return role === 'operator'
      ? { kind: 'operator_resume' }
      : { kind: 'customer_message', text: line };
  }

  // 其余整行：customer 是消息；operator 只接受元命令
  return role === 'operator'
    ? { kind: 'operator_reject' }
    : { kind: 'customer_message', text: line };
}

export interface ReplDeps {
  handleTurn(input: TurnInput): Promise<TurnResult>;
  print(text: string): void;
}

export async function startRepl(deps: ReplDeps): Promise<number> {
  let role: CliRole = 'customer';
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: 'customer> ',
  });

  return new Promise((resolve) => {
    rl.prompt();
    rl.on('line', (line: string) => {
      const task = dispatchLine(role, line, deps).then((nextRole) => {
        if (nextRole !== undefined) {
          role = nextRole;
          rl.setPrompt(`${role}> `);
        }
        rl.prompt();
      });
      void task;
    });
    rl.on('close', () => resolve(0));
  });
}

async function dispatchLine(
  role: CliRole,
  line: string,
  deps: ReplDeps,
): Promise<CliRole | undefined> {
  const parsed = parseLine(role, line);
  switch (parsed.kind) {
    case 'empty':
      await emitTurn({ kind: 'empty' }, deps);
      return undefined;
    case 'customer_message':
      await emitTurn({ kind: 'customer_message', text: parsed.text }, deps);
      return undefined;
    case 'operator_resume':
      await emitTurn({ kind: 'operator_resume' }, deps);
      return undefined;
    case 'switch_role':
      return parsed.role;
    case 'help':
      deps.print(HELP_TEXT);
      return undefined;
    case 'quit':
      process.exit(0);
      return undefined;
    case 'operator_reject':
      deps.print(OPERATOR_REJECT_TEXT);
      return undefined;
  }
}

async function emitTurn(input: TurnInput, deps: ReplDeps): Promise<void> {
  const result = await deps.handleTurn(input);
  deps.print(formatSummary(result));
}
