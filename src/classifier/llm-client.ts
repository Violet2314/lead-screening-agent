/**
 * LLM 客户端：凭证只从环境变量读取（FR-018 / Constitution IV），
 * 永不打印 API Key 或完整系统提示到日志 / stdout / stderr。
 * 本文件在 T010 阶段只做凭证装配；真实 HTTP 调用在 T015 接入。
 */

import type { ClassifierProposal } from './parse.js';

export interface ClassifierConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  /** 可选 HTTP 代理（如 http://127.0.0.1:7897） */
  proxyUrl?: string;
  timeoutMs: number;
}

export const DEFAULT_BASE_URL =
  'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_MODEL = 'gemini-2.5-flash';
const DEFAULT_TIMEOUT_MS = 20_000;

/**
 * 只从 process.env 读凭证；缺 key 返回 null（由调用方决定退出码）。
 * 不接受把密钥写进代码或提示词的路径。
 */
export function readClassifierConfig(): ClassifierConfig | null {
  const apiKey = process.env['LLM_API_KEY']?.trim();
  if (!apiKey) return null;
  const config: ClassifierConfig = {
    apiKey,
    baseUrl: process.env['LLM_BASE_URL']?.trim() || DEFAULT_BASE_URL,
    model: process.env['LLM_MODEL']?.trim() || DEFAULT_MODEL,
    timeoutMs: parsePositiveInt(process.env['LLM_TIMEOUT_MS']) ?? DEFAULT_TIMEOUT_MS,
  };
  const proxy =
    process.env['LLM_PROXY']?.trim() ||
    process.env['HTTPS_PROXY']?.trim() ||
    process.env['https_proxy']?.trim();
  if (proxy) config.proxyUrl = proxy;
  return config;
}

function parsePositiveInt(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export interface Classifier {
  classify(text: string): Promise<ClassifierProposal>;
}

export function createClassifier(_config: ClassifierConfig): Classifier {
  return {
    // T015 接入真实 LLM HTTP 调用；在此之前 fail closed（抛错 → llm_failed）
    async classify(_text: string): Promise<ClassifierProposal> {
      throw new Error('classifier not implemented yet (T015)');
    },
  };
}
