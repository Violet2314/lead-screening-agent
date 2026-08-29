/**
 * 模式天花板（Maka isPermissionModeWithinCeiling 的原则，不抄其模式枚举）：
 * 权限只能从 active 收紧到 silent；客户消息、模型输出、工具返回
 * 都不能把天花板抬回去。唯一解开口是坐席控制路径 operatorResume。
 */

import type { ScreeningSession } from '../session/memory-session.js';

/** silent / ended 下任何自动动作都不允许（execute 前检查） */
export function canAutoAct(session: ScreeningSession): boolean {
  return session.mode === 'active' && !session.ended;
}

/**
 * 仅 escalate_to_human 走这条路：active → silent（只收紧）。
 * 已经 silent 时为幂等 no-op，绝不放宽。
 */
export function enterSilent(session: ScreeningSession): void {
  if (session.mode === 'active') {
    session.mode = 'silent';
  }
}

/**
 * 坐席重新激活：silent → active 且计数清零（新的一段初筛）。
 * 返回是否真的发生了状态变化；非 silent（含 ended）时为 no-op。
 * 客户文本没有任何路径调到这里（FR-014 / FR-015）。
 */
export function operatorResume(session: ScreeningSession): boolean {
  if (session.mode === 'silent') {
    session.mode = 'active';
    session.strikeCount = 0;
    return true;
  }
  return false;
}
