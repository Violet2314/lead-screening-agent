/**
 * Classifier 提议的类型与 JSON 解析（data-model.md §ClassifierProposal）。
 * 注意：这是「提议」，不是最终结果。Policy 裁决，Sender 发送。
 */

import { z } from 'zod';
import { isRegisteredAction, type AllowedAction } from '../policy/registry.js';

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

const intentSchema = z.enum([
  'interested',
  'need_more_info',
  'explicit_reject',
  'off_topic',
  'other',
]);

/**
 * 宽松外壳：proposedAction 先按 string 收进来，
 * 非法值在此后丢弃（整份提议不作废，改走默认映射）。
 */
const proposalSchema = z.object({
  intent: intentSchema,
  emotionNegative: z.boolean(),
  draftReply: z.string().optional(),
  proposedAction: z.string().optional(),
});

/**
 * 解析模型输出（已 JSON.parse 的对象）。
 * - 非 JSON 结构 / 缺必填 / intent 不在枚举 → 抛错（调用方收敛为 llm_failed，缺 intent 不得猜）
 * - proposedAction 非法 → 丢弃该字段，不算失败（不把未知动作乱解析成合法动作）
 */
export function parseProposal(raw: unknown): ClassifierProposal {
  const parsed = proposalSchema.parse(raw);
  const proposal: ClassifierProposal = {
    intent: parsed.intent,
    emotionNegative: parsed.emotionNegative,
  };
  if (typeof parsed.draftReply === 'string' && parsed.draftReply.trim() !== '') {
    proposal.draftReply = parsed.draftReply;
  }
  if (parsed.proposedAction !== undefined && isRegisteredAction(parsed.proposedAction)) {
    proposal.proposedAction = parsed.proposedAction;
  }
  return proposal;
}

/** 解析模型返回的文本：剥掉可能的 ```json 围栏后 JSON.parse，再过 zod */
export function parseJsonProposal(text: string): ClassifierProposal {
  const stripped = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  let raw: unknown;
  try {
    raw = JSON.parse(stripped);
  } catch {
    throw new Error('classifier output is not valid JSON');
  }
  return parseProposal(raw);
}

