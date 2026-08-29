/**
 * 内存会话：一次运行一个会话，退出即丢（FR-023）。
 * 生命周期枚举与状态迁移由服务层拥有（Constitution II）：
 * 模型、客户文本、工具返回都没有任何指向更高权限的边。
 */

export type SessionMode = 'active' | 'silent';

export interface ScreeningSession {
  /** 仅 escalate_to_human 进入 silent；仅坐席 resume 回 active */
  mode: SessionMode;
  /** mark_not_interested 置 true 后不可再执行四动作 */
  ended: boolean;
  /** 答非所问 ∪ 情绪不满 的连续计数（0/1/2），由 Policy 维护 */
  strikeCount: 0 | 1 | 2;
  /** epoch ms；仅 Sender 在成功 emit 后写入 */
  lastCustomerVisibleAt: number | null;
  /** 仅标记，不发送 */
  followupScheduled: boolean;
}

export function createSession(): ScreeningSession {
  return {
    mode: 'active',
    ended: false,
    strikeCount: 0,
    lastCustomerVisibleAt: null,
    followupScheduled: false,
  };
}
