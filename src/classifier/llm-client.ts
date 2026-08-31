/**
 * LLM 客户端：只做意图分类提议，不拥有 Policy / Sender。
 * 默认走题面 Gemini 密钥（直连 Google；可选 LLM_PROXY_URL 走 HTTP 代理）。
 * `crsr_` 开头的 Cursor key 仍走 @cursor/sdk，作为备用。
 * 凭证只从环境变量读取；密钥只用于请求头，永不进入 prompt / 日志 / stdout。
 */

import { Agent } from '@cursor/sdk';
import type { Run, RunResult, SDKAgent } from '@cursor/sdk';
import { fetch as undiciFetch, ProxyAgent } from 'undici';
import { parseJsonProposal } from './parse.js';
import type { ClassifierProposal } from './parse.js';
import { CLASSIFIER_SYSTEM_PROMPT } from './system-prompt.js';

export { CLASSIFIER_SYSTEM_PROMPT };

export type LlmProvider = 'gemini' | 'cursor';

export interface ClassifierConfig {
  apiKey: string;
  /** Gemini 模型 id（如 gemini-3.6-flash）或 Cursor 模型目录 id */
  model: string;
  timeoutMs: number;
  provider: LlmProvider;
  /** 仅 Gemini：可选 HTTP 代理。未设置则直连 Google */
  proxyUrl?: string;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.6-flash';
export const DEFAULT_CURSOR_MODEL = 'grok-4.6';
export const DEFAULT_MODEL = DEFAULT_GEMINI_MODEL;
const DEFAULT_TIMEOUT_MS = 60_000;
const ASYNC_DISPOSE = Symbol.for('nodejs.asyncDispose');

export function detectProvider(apiKey: string): LlmProvider {
  return apiKey.startsWith('crsr_') ? 'cursor' : 'gemini';
}

/**
 * 只从 process.env 读凭证；缺 key 返回 null（由调用方决定退出码）。
 * 不接受把密钥写进代码或提示词的路径。
 */
export function readClassifierConfig(): ClassifierConfig | null {
  const apiKey = process.env['LLM_API_KEY']?.trim();
  if (!apiKey) return null;
  const timeoutRaw = Number.parseInt(process.env['LLM_TIMEOUT_MS'] ?? '', 10);
  const provider = detectProvider(apiKey);
  const fallbackModel = provider === 'cursor' ? DEFAULT_CURSOR_MODEL : DEFAULT_GEMINI_MODEL;
  return {
    apiKey,
    model: process.env['LLM_MODEL']?.trim() || fallbackModel,
    timeoutMs: Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : DEFAULT_TIMEOUT_MS,
    provider,
    proxyUrl: process.env['LLM_PROXY_URL']?.trim() || undefined,
  };
}

export interface Classifier {
  classify(text: string): Promise<ClassifierProposal>;
}

export function createClassifier(config: ClassifierConfig): Classifier {
  return {
    async classify(text: string): Promise<ClassifierProposal> {
      const prompt = `${CLASSIFIER_SYSTEM_PROMPT}\n客户消息：「${text}」`;
      const once = () =>
        config.provider === 'gemini'
          ? runGeminiPrompt(prompt, config)
          : runCursorPrompt(prompt, config);
      try {
        return parseJsonProposal(await once());
      } catch (error) {
        if (config.provider !== 'gemini') throw error;
        return parseJsonProposal(await once());
      }
    },
  };
}

function redactSecret(text: string, secret: string): string {
  return secret ? text.split(secret).join('[REDACTED]') : text;
}

function geminiModelId(model: string): string {
  return model.replace(/^models\//, '');
}

function extractGeminiText(payload: unknown): string {
  const candidate = (payload as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })
    .candidates?.[0];
  const parts = candidate?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts.map((part) => (typeof part.text === 'string' ? part.text : '')).join('');
}

async function runGeminiPrompt(prompt: string, config: ClassifierConfig): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModelId(config.model)}:generateContent`;
  try {
    const response = await undiciFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 2048,
          responseMimeType: 'application/json',
        },
      }),
      ...(config.proxyUrl ? { dispatcher: new ProxyAgent(config.proxyUrl) } : {}),
      signal: controller.signal,
    });
    const bodyText = await response.text();
    if (!response.ok) {
      throw new Error(
        `Gemini HTTP ${response.status}: ${redactSecret(bodyText.slice(0, 300), config.apiKey)}`,
      );
    }
    const text = extractGeminiText(JSON.parse(bodyText) as unknown).trim();
    if (!text) {
      throw new Error('Gemini returned empty text');
    }
    return text;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`LLM request timed out after ${config.timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function runCursorPrompt(prompt: string, config: ClassifierConfig): Promise<string> {
  const result = await runCursorAgent(prompt, config);
  if (result.status !== 'finished') {
    throw new Error(`agent run ended with status ${result.status}`);
  }
  return result.result ?? '';
}

async function runCursorAgent(prompt: string, config: ClassifierConfig): Promise<RunResult> {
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
