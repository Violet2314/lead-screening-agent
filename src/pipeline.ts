/**
 * Turn 管线编排入口：runTurn(session, input, deps) → TurnResult。
 *
 * 执行序对齐 functioncall.go：先权限检查，deny 则不执行。
 * 治理对齐 governance.go：短循环发生在调模型之前（Authorize before model）——
 * 空输入 / 已结束 / 静默的轮次根本不进 Classifier。
 */

import type { ClassifierProposal } from './classifier/parse.js';
import type { AllowedAction } from './policy/registry.js';
import type { ScreeningSession, SessionMode } from './session/memory-session.js';

export type BlockedReason =
  | 'rate_limited'
  | 'silent'
  | 'ended'
  | 'empty'
  | 'invalid_action'
  | 'llm_failed'
  | null;

export type TurnInput =
  | { kind: 'customer_message'; text: string; now?: number }
  | { kind: 'operator_resume'; now?: number }
  | { kind: 'empty'; now?: number };

export interface TurnResult {
  intent: ClassifierProposal['intent'] | null;
  emotionNegative: boolean | null;
  strikeCount: 0 | 1 | 2;
  decidedAction: AllowedAction | 'none';
  customerVisible: string | null;
  blockedReason: BlockedReason;
  mode: SessionMode;
  ended: boolean;
}

export interface TurnDeps {
  /** LLM 分类（可失败；失败由管线收敛为 llm_failed） */
  classify(text: string): Promise<ClassifierProposal>;
  /** 时钟（可注入，便于测 60s 窗口） */
  now(): number;
  /** 唯一对外发送口；仅 Sender 调用（Constitution I / D） */
  emit(text: string): void;
}

function snapshot(
  session: ScreeningSession,
  overrides: Partial<TurnResult>,
): TurnResult {
  return {
    intent: null,
    emotionNegative: null,
    strikeCount: session.strikeCount,
    decidedAction: 'none',
    customerVisible: null,
    blockedReason: null,
    mode: session.mode,
    ended: session.ended,
    ...overrides,
  };
}

export async function runTurn(
  session: ScreeningSession,
  input: TurnInput,
  deps: TurnDeps,
): Promise<TurnResult> {
  // 治理在调模型之前：短循环一律不碰 classify（T009）
  if (input.kind === 'empty') {
    return snapshot(session, { blockedReason: 'empty' });
  }
  if (input.kind === 'customer_message') {
    if (session.ended) {
      return snapshot(session, { blockedReason: 'ended' });
    }
    if (session.mode === 'silent') {
      return snapshot(session, { blockedReason: 'silent' });
    }
    // happy path（classify → policy → sender）在 T018 接入
    throw new Error('runTurn: happy path not implemented yet (T018)');
  }
  // operator_resume 的坐席控制路径在 T033 接入
  throw new Error('runTurn: operator_resume not implemented yet (T033)');
}
