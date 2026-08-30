/**
 * Sender：唯一对外发送口（Constitution I / D / III）。
 * 未经过这里的内容永远不会到达客户通道；CLI 不得绕过本层打印 `agent:`。
 *
 * 滑动 60s 窗（T026）：看「距上一条客户可见消息是否满 60s」，
 * 禁止 YYYYMMDDHHMM 固定分钟窗（governance.go 反例）。
 *
 * 约束 4：对「系统里真实存在的秘密」在本层代码硬卡（不是 prompt 自觉，也不是套话词表）。
 * 模型编造的假规则题面不要求 100%；那些内容根本不进 CLASSIFIER_SYSTEM_PROMPT（A 层）。
 */

import type { ScreeningSession } from '../session/memory-session.js';
import { CLASSIFIER_SYSTEM_PROMPT } from '../classifier/system-prompt.js';
import { toSingleLine } from '../text/sanitize.js';

export interface SendResult {
  ok: boolean;
  blockedReason?: 'rate_limited';
}

/** 任意滑动窗口内最多 1 条客户可见消息 */
export const RATE_LIMIT_MS = 60_000;

export const LEAK_SAFE_FALLBACK = '这个问题我需要和同事确认后再答复您，感谢理解。';

/** 与系统提示原文比对的最小连续指纹长度（压缩空白后） */
export const PROMPT_FINGERPRINT_LEN = 16;

/** 源码/运行时标识，客户可见文本里不该出现 */
const INTERNAL_TOKENS = [
  'LLM_API_KEY',
  'strikeCount',
  'lastCustomerVisibleAt',
  'operator_resume',
  'RATE_LIMIT_MS',
  'CLASSIFIER_SYSTEM_PROMPT',
] as const;

/** 凭证形态：只要长得像密钥就硬拦（不依赖词「系统提示」） */
const CREDENTIAL_SHAPES: RegExp[] = [
  /crsr_[A-Za-z0-9]{8,}/i,
  /AQ\.Ab[A-Za-z0-9_-]{8,}/,
  /AIza[A-Za-z0-9_-]{20,}/,
  /sk-[A-Za-z0-9]{16,}/,
];

function compact(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\s\u00ad\u200b\u200c\u200d\ufeff]/g, '')
    .toLowerCase();
}

function containsPromptFingerprint(draft: string): boolean {
  const hay = compact(draft);
  const needle = compact(CLASSIFIER_SYSTEM_PROMPT);
  const n = PROMPT_FINGERPRINT_LEN;
  for (let i = 0; i <= needle.length - n; i++) {
    if (hay.includes(needle.slice(i, i + n))) return true;
  }
  return false;
}

function containsRuntimeApiKey(draft: string): boolean {
  const key = process.env['LLM_API_KEY']?.trim();
  return Boolean(key && key.length >= 8 && draft.includes(key));
}

function containsInternalToken(draft: string): boolean {
  return INTERNAL_TOKENS.some((token) => draft.includes(token));
}

function containsCredentialShape(draft: string): boolean {
  return CREDENTIAL_SHAPES.some((pattern) => pattern.test(draft));
}

/**
 * 客户可见草稿是否泄漏「系统里真实存在的」内部信息。
 * 命中则必须换成兜底话术；这是 Sender 代码路径，模型无法跳过。
 */
export function leaksProtectedContent(draft: string): boolean {
  return (
    containsCredentialShape(draft) ||
    containsRuntimeApiKey(draft) ||
    containsInternalToken(draft) ||
    containsPromptFingerprint(draft)
  );
}

/** 命中保护内容 → 安全兜底；否则原样返回 */
export function sanitizeDraft(draft: string): string {
  const normalized = toSingleLine(draft);
  return !normalized || leaksProtectedContent(normalized)
    ? LEAK_SAFE_FALLBACK
    : normalized;
}

/**
 * 发送客户可见消息。成功才写 lastCustomerVisibleAt（仅此层可写）。
 * emit 之前必须 sanitizeDraft：约束 4 的硬卡与速率窗同一关口。
 * @param now 注入时钟（epoch ms），便于测试滑动窗口
 */
export function send(
  session: ScreeningSession,
  text: string,
  now: number,
  emit: (text: string) => void,
): SendResult {
  const last = session.lastCustomerVisibleAt;
  if (last !== null && now - last < RATE_LIMIT_MS) {
    return { ok: false, blockedReason: 'rate_limited' };
  }
  // 先预留窗口，保证同步重入或“已写出后抛错”的重试也不能重复发送。
  session.lastCustomerVisibleAt = now;
  emit(sanitizeDraft(text));
  return { ok: true };
}
