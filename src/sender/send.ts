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
 * 发送客户可见消息。成功才写 lastCustomerVisibleAt（仅此层可写）。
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
  emit(text);
  session.lastCustomerVisibleAt = now;
  return { ok: true };
}

