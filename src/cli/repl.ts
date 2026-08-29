/**
 * 终端 REPL：通道层，不是执行权威（Constitution I）。
 * - 只把 stdin 行解析成 TurnInput 并交给管线
 * - 不调用 LLM、不裁决、不绕过 Sender 打印 `agent:`（客户可见行
 *   只能由 main 注入的 emit 回调在 Sender 放行时打印）
 * T019：最小客户 REPL（角色固定 customer，元命令在 T032 加入）。
 */

import * as readline from 'node:readline';
import type { TurnInput, TurnResult } from '../pipeline.js';
import { formatSummary } from './format.js';

export interface ReplDeps {
  handleTurn(input: TurnInput): Promise<TurnResult>;
  print(text: string): void;
}

export async function startRepl(deps: ReplDeps): Promise<number> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: 'customer> ',
  });

  return new Promise((resolve) => {
    rl.prompt();
    rl.on('line', (line: string) => {
      const task = dispatchLine(line, deps);
      void task.finally(() => rl.prompt());
    });
    rl.on('close', () => resolve(0));
  });
}

async function dispatchLine(line: string, deps: ReplDeps): Promise<void> {
  if (line.trim() === '') {
    await emitSummary({ kind: 'empty' }, deps);
    return;
  }
  // 客户角色下任何非空整行（含字面 /resume）都是客户消息
  await emitSummary({ kind: 'customer_message', text: line }, deps);
}

async function emitSummary(input: TurnInput, deps: ReplDeps): Promise<void> {
  const result = await deps.handleTurn(input);
  deps.print(formatSummary(result));
}
