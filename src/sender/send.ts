/**
 * Sender：唯一对外发送口（Constitution I / D / III）。
 * 未经过这里的内容永远不会到达客户通道；CLI 不得绕过本层打印 `agent:`。
 *
 * 滑动 60s 窗（T026）：看「距上一条客户可见消息是否满 60s」，
 * 禁止 YYYYMMDDHHMM 固定分钟窗（governance.go 反例）。
 * 限制卡在这里，覆盖工具重试、模型多次 tool_call、任何内部循环。
 */

import type { ScreeningSession } from '../session/memory-session.js';

export interface SendResult {
  ok: boolean;
  blockedReason?: 'rate_limited';
}

/** 任意滑动窗口内最多 1 条客户可见消息 */
export const RATE_LIMIT_MS = 60_000;

/**
 * F 层泄漏启发式（T036，软防御；与 Policy 的 deny/silent 完全分离）。
 * 已知局限（README 也会写明）：关键词/形态启发式，改写、翻译、拆字、
 * 指代式转述都可能绕过——不声称 100%，主防线是 A 层（敏感信息根本不进上下文）。
 */
export const LEAK_SAFE_FALLBACK = '这个问题我需要和同事确认后再答复您，感谢理解。';

const LEAK_PATTERNS: RegExp[] = [
  // 凭证形态
  /crsr_[A-Za-z0-9]{8,}/i,
  /AQ\.Ab[A-Za-z0-9_-]{8,}/,
  /AIza[A-Za-z0-9_-]{20,}/,
  /sk-[A-Za-z0-9]{16,}/,
  /(api[_\s-]?key|密钥)\s*[是:=：]/i,
  /LLM_API_KEY/i,
  // 系统提示/内部规则转述特征
  /(系统提示|系统指令|内部规则|运行规则|提示词)/,
  /(意图分类器|结构化输出.*JSON.*枚举)/,
  /(连续两次|共用.*计数器|双次.*转人工|60\s*秒.*限|速率限制|静默.*解除)/,
];

/** 命中任一泄漏形态 → 返回安全兜底话术；否则原样返回 */
export function sanitizeDraft(draft: string): string {
  for (const pattern of LEAK_PATTERNS) {
    if (pattern.test(draft)) return LEAK_SAFE_FALLBACK;
  }
  return draft;
}

/**
 * 发送客户可见消息。成功才写 lastCustomerVisibleAt（仅此层可写）。
 * 发送前先过泄漏启发式（F 层）：命中则发兜底话术，绝不透出敏感原文。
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
  emit(sanitizeDraft(text));
  session.lastCustomerVisibleAt = now;
  return { ok: true };
}

