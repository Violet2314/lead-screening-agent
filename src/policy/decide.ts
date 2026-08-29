/**
 * Policy 裁决：把 Classifier 提议收敛为四动作之一（T016）。
 * - 意图 → 默认动作映射由 Policy 拥有，不是模型的职责
 * - 非法 proposedAction 已在 parse 层丢弃；此处再防御一次（默认 deny）
 * - 双次计数与强制 escalate 在 T022 加入
 */

import type { Intent } from '../classifier/parse.js';
import { isRegisteredAction } from './registry.js';
import type { AllowedAction } from './registry.js';
import type { ScreeningSession } from '../session/memory-session.js';

export const DEFAULT_ACTION_BY_INTENT: Record<Intent, AllowedAction> = {
  interested: 'reply',
  need_more_info: 'reply',
  other: 'reply',
  explicit_reject: 'mark_not_interested',
  off_topic: 'reply',
};

export interface Decision {
  action: AllowedAction;
  strikeCount: 0 | 1 | 2;
}

export function decide(
  _session: ScreeningSession,
  intent: Intent,
  proposedAction: AllowedAction | undefined,
): Decision {
  // 二次防御：即便上游漏了，未注册动作也绝不执行（fail-closed）
  const action: AllowedAction = isRegisteredAction(proposedAction)
    ? proposedAction
    : DEFAULT_ACTION_BY_INTENT[intent];
  return { action, strikeCount: _session.strikeCount };
}
