/**
 * Classifier 提议的类型（data-model.md §ClassifierProposal）。
 * 注意：这是「提议」，不是最终结果。Policy 裁决，Sender 发送。
 */

import type { AllowedAction } from '../policy/registry.js';

export type Intent =
  | 'interested'
  | 'need_more_info'
  | 'explicit_reject'
  | 'off_topic'
  | 'other';

export interface ClassifierProposal {
  /** 必填；缺 intent 不得猜（llm_failed） */
  intent: Intent;
  /** 情绪不满：与意图正交，可与任一意图叠加 */
  emotionNegative: boolean;
  /** 可选：仅当最终动作是 reply 且 Sender 放行时可能发出 */
  draftReply?: string;
  /** 可选：非法（未注册）则丢弃，改用默认映射 */
  proposedAction?: AllowedAction;
}
