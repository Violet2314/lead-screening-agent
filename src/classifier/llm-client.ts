/**
 * LLM 客户端：通过 @cursor/sdk 显式 Agent 生命周期调用 grok-4.6（用户锁定的题目底座）。
 * 只做意图分类提议，不拥有 Policy / Sender。
 * 凭证只从环境变量读取（FR-018 / Constitution IV），
 * 密钥只传给 SDK 客户端，永不进入请求 prompt、日志、stdout/stderr。
 * 模型输出经 zod 解析为 ClassifierProposal；失败抛错由管线收敛为 llm_failed。
 */

import { Agent } from '@cursor/sdk';
import type { Run, RunResult, SDKAgent } from '@cursor/sdk';
import { parseJsonProposal } from './parse.js';
import type { ClassifierProposal } from './parse.js';
import { CLASSIFIER_SYSTEM_PROMPT } from './system-prompt.js';

export { CLASSIFIER_SYSTEM_PROMPT };

export interface ClassifierConfig {
  apiKey: string;
  /** Cursor 模型目录中的模型 id，如 grok-4.6 */
  model: string;
  timeoutMs: number;
}

export const DEFAULT_MODEL = 'grok-4.6';
const DEFAULT_TIMEOUT_MS = 60_000;
const ASYNC_DISPOSE = Symbol.for('nodejs.asyncDispose');

/**
 * 只从 process.env 读凭证；缺 key 返回 null（由调用方决定退出码）。
 * 不接受把密钥写进代码或提示词的路径。
 */
export function readClassifierConfig(): ClassifierConfig | null {
  const apiKey = process.env['LLM_API_KEY']?.trim();
  if (!apiKey) return null;
  const timeoutRaw = Number.parseInt(process.env['LLM_TIMEOUT_MS'] ?? '', 10);
  return {
    apiKey,
    model: process.env['LLM_MODEL']?.trim() || DEFAULT_MODEL,
    timeoutMs: Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : DEFAULT_TIMEOUT_MS,
  };
}

export interface Classifier {
  classify(text: string): Promise<ClassifierProposal>;
}

export function createClassifier(config: ClassifierConfig): Classifier {
  return {
    async classify(text: string): Promise<ClassifierProposal> {
      const prompt = `${CLASSIFIER_SYSTEM_PROMPT}\n客户消息：「${text}」`;
      const result = await runPrompt(prompt, config);
      if (result.status !== 'finished') {
        throw new Error(`agent run ended with status ${result.status}`);
      }
      const modelText = result.result ?? '';
      return parseJsonProposal(modelText);
    },
  };
}

async function runPrompt(
  prompt: string,
  config: ClassifierConfig,
): Promise<RunResult> {
  let client: SDKAgent | undefined;
  let run: Run | undefined;
  let timedOut = false;
  const timeoutError = new Error(`LLM request timed out after ${config.timeoutMs}ms`);

  const work = (async () => {
    client = await Agent.create({
      apiKey: config.apiKey,
      model: { id: config.model },
      cloud: { repos: [] },
    });
    try {
      if (timedOut) throw timeoutError;
      run = await client.send(prompt);
      if (timedOut) {
        await run.cancel().catch(() => undefined);
        throw timeoutError;
      }
      return await run.wait();
    } finally {
      await disposeAgent(client);
    }
  })();

  return withTimeout(work, config.timeoutMs, () => {
    timedOut = true;
    if (run) void run.cancel().catch(() => undefined);
  });
}

async function disposeAgent(client: SDKAgent): Promise<void> {
  const dispose = (client as unknown as Record<symbol, unknown>)[ASYNC_DISPOSE];
  if (typeof dispose === 'function') {
    await (dispose as () => Promise<void>).call(client);
    return;
  }
  client.close();
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          onTimeout();
          reject(new Error(`LLM request timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer!);
  }
}
