/**
 * LLM 客户端：通过 @cursor/sdk `Agent.prompt` 调用 grok-4.6（用户锁定的题目底座）。
 * 只做意图分类提议，不拥有 Policy / Sender。
 * 凭证只从环境变量读取（FR-018 / Constitution IV），
 * 密钥只传给 SDK 客户端，永不进入请求 prompt、日志、stdout/stderr。
 * 模型输出经 zod 解析为 ClassifierProposal；失败抛错由管线收敛为 llm_failed。
 */

import { Agent } from '@cursor/sdk';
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
      // 单轮即弃：create → send → wait → dispose；超时兜底 fail closed
      const waitPromise = Agent.prompt(prompt, {
        apiKey: config.apiKey,
        model: { id: config.model },
        cloud: { repos: [] },
      });
      const run = await withTimeout(waitPromise, config.timeoutMs);
      if (run.status !== 'finished') {
        throw new Error(`agent run ended with status ${run.status}`);
      }
      const modelText = run.result ?? '';
      return parseJsonProposal(modelText);
    },
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => {
      setTimeout(() => reject(new Error(`LLM request timed out after ${timeoutMs}ms`)), timeoutMs);
    }),
  ]);
}
