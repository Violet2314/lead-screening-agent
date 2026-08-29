/**
 * Sender：唯一对外发送口（Constitution I / D）。
 * 未经过这里的内容永远不会到达客户通道；CLI 不得绕过本层打印 `agent:`。
 * T017：先实现 emit + 记录 lastCustomerVisibleAt；
 * T026 再加 60 秒滑动窗（禁止 YYYYMMDDHHMM 固定分钟窗）。
 */

import type { ScreeningSession } from '../session/memory-session.js';

export interface SendResult {
  ok: boolean;
  blockedReason?: 'rate_limited';
}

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
  emit(text);
  session.lastCustomerVisibleAt = now;
  return { ok: true };
}
