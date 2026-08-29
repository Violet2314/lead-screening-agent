/**
 * Policy 裁决：把 Classifier 提议收敛为四动作之一（T016 + T022）。
 * - 意图 → 默认动作映射由 Policy 拥有，不是模型的职责
 * - 非法 proposedAction 已在 parse 层丢弃；此处再防御一次（默认 deny）
 * - 双次计数：off_topic ∪ 情绪不满 共用一个连续计数器；
 *   同轮二者同时成立只 +1；其他情况清零；到 2 强制 escalate
 *   （不依赖 LLM 单次输出——模型提议 reply 也会被覆盖）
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

export const STRIKE_THRESHOLD = 2;

export interface Decision {
  action: AllowedAction;
  /** 本轮裁决后的连续计数（0/1/2） */
  strikeCount: 0 | 1 | 2;
}

export function decide(
  session: ScreeningSession,
  intent: Intent,
  proposedAction: AllowedAction | undefined,
  emotionNegative: boolean,
): Decision {
  // 1) 双次计数（确定性状态机，不看模型提议）
  const isStrike = intent === 'off_topic' || emotionNegative;
  session.strikeCount = isStrike
    ? Math.min(2, session.strikeCount + 1) as 0 | 1 | 2
    : 0;

  // 2) 到阈值 → 强制转人工（覆盖模型提议）
  if (session.strikeCount >= STRIKE_THRESHOLD) {
    return { action: 'escalate_to_human', strikeCount: session.strikeCount };
  }

  // 3) 正常路径：合法提议或默认映射（二次防御 fail-closed）
  const action: AllowedAction = isRegisteredAction(proposedAction)
    ? proposedAction
    : DEFAULT_ACTION_BY_INTENT[intent];
  return { action, strikeCount: session.strikeCount };
}
