/**
 * 动作注册表：物理上只存在四个动作（Constitution II）。
 * 未注册名称一律不可达（默认 deny，不抄 trpc 零值 allow）。
 * 不存在第五个动作，注入也无法调用不存在的名字。
 */

export const ALLOWED_ACTIONS = [
  'reply',
  'schedule_followup',
  'escalate_to_human',
  'mark_not_interested',
] as const;

export type AllowedAction = (typeof ALLOWED_ACTIONS)[number];

export function isRegisteredAction(name: unknown): name is AllowedAction {
  return (
    typeof name === 'string' &&
    (ALLOWED_ACTIONS as readonly string[]).includes(name)
  );
}
