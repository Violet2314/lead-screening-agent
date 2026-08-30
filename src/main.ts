/**
 * 入口：装配 Classifier → Policy → Sender → REPL，并从 .env 装载本地凭证。
 * 缺少 LLM_API_KEY 时以退出码 1 失败，不进入「假装有兴趣」的对话。
 */

import { existsSync, readFileSync } from 'node:fs';
import { runTurn } from './pipeline.js';
import type { TurnDeps } from './pipeline.js';
import { createClassifier, readClassifierConfig } from './classifier/llm-client.js';
import { createSession } from './session/memory-session.js';
import { startRepl } from './cli/repl.js';
import { createCliIo } from './cli/io.js';
import { formatResumeNote } from './cli/format.js';

/** 极简 .env 加载：KEY=VALUE，不覆盖已有环境变量，不打印任何值 */
function loadDotEnv(path = '.env'): void {
  if (!existsSync(path)) return;
  const content = readFileSync(path, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

async function main(): Promise<number> {
  loadDotEnv();
  const config = readClassifierConfig();
  if (!config) {
    console.error(
      '启动失败：缺少 LLM_API_KEY。请复制 .env.example 为 .env 并填写 Cursor API key（crsr_；.env 不入库）。',
    );
    return 1;
  }

  const classifier = createClassifier(config);
  const session = createSession();
  const io = createCliIo();
  const paint = (label: string) =>
    io.isTty && process.env['NO_COLOR'] !== '1' ? `\x1b[32m${label}\x1b[0m` : label;

  // emit 是唯一能把客户可见文本写到 stdout 的回调，只被 Sender 调用
  const deps: TurnDeps = {
    // 失败原因打到 stderr（不含密钥），操作者当轮可见（FR-025）
    classify: async (text) => {
      try {
        return await classifier.classify(text);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`[classifier] 本轮失败：${message}`);
        throw error;
      }
    },
    now: () => Date.now(),
    emit: (text) => io.print(`${paint('agent:')} ${text}`),
  };

  return startRepl({
    io,
    // 装配层持有 session：坐席 /resume 的前后状态对比在这里做（repl 不懂会话）
    handleTurn: async (input) => {
      const wasSilent = session.mode === 'silent';
      const result = await runTurn(session, input, deps);
      if (input.kind === 'operator_resume') {
        io.print(formatResumeNote(wasSilent && result.mode === 'active'), 'meta');
      }
      return result;
    },
  });
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(`启动失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
