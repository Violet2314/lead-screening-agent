/**
 * Turn 管线编排入口：runTurn(session, input, deps) → TurnResult。
 *
 * 执行序对齐 functioncall.go：先权限检查，deny 则不执行。
 * 治理对齐 governance.go：短循环发生在调模型之前（Authorize before model）——
 * 空输入 / 已结束 / 静默的轮次根本不进 Classifier。
 */

import type { ClassifierProposal } from './classifier/parse.js';
import { decide } from './policy/decide.js';
import { canAutoAct, enterSilent, operatorResume } from './policy/ceiling.js';
import type { AllowedAction } from './policy/registry.js';
import { send, sanitizeDraft, RATE_LIMIT_MS } from './sender/send.js';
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
  /** 仅 rate_limited 时有值：还需多少秒才能再对客户开口 */
  retryAfterSec: number | null;
  /** 本轮模型草稿；仅供受信调用方诊断，不得写入客户共享通道 */
  llmDraft: string | null;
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
    retryAfterSec: null,
    llmDraft: null,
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
    const now = input.now;
    return runCustomerTurn(
      session,
      input.text,
      () => now ?? deps.now(),
      deps,
    );
  }
  // 坐席控制路径（T033）：不经 Classifier、不算四动作；
  // 只有这里能解除 silent（ceiling.operatorResume），客户文本没有任何边指向 active
  operatorResume(session);
  return snapshot(session, {});
}

/** happy path：classify → policy 裁决 → 会话效应 → 仅 reply 走 Sender */
async function runCustomerTurn(
  session: ScreeningSession,
  text: string,
  now: () => number,
  deps: TurnDeps,
): Promise<TurnResult> {
  let proposal: ClassifierProposal;
  try {
    proposal = await deps.classify(text);
  } catch {
    // LLM 失败：fail closed——不发消息、不改 strike/mode/ended（FR-025）
    return snapshot(session, { blockedReason: 'llm_failed' });
  }

  // classify 是异步边界；其他在途轮次可能已经收紧会话状态。
  if (!canAutoAct(session)) {
    return snapshot(session, {
      blockedReason: session.ended ? 'ended' : 'silent',
    });
  }

  const decision = decide(session, proposal.intent, proposal.proposedAction, proposal.emotionNegative);
  const action = decision.action;

  // 会话效应（data-model §AllowedAction）
  if (action === 'schedule_followup') {
    session.followupScheduled = true;
  } else if (action === 'escalate_to_human') {
    session.followupScheduled = false;
    enterSilent(session);
  } else if (action === 'mark_not_interested') {
    session.followupScheduled = false;
    session.ended = true;
  }

  const llmDraft = proposal.draftReply?.trim() || null;
  const base = snapshot(session, {
    intent: proposal.intent,
    emotionNegative: proposal.emotionNegative,
    decidedAction: action,
    llmDraft,
  });

  // 仅 reply 产生客户可见消息，且必须过 Sender（约束 4 硬卡在 emit 前）
  if (action === 'reply') {
    const draft = proposal.draftReply?.trim();
    if (!draft) {
      // 裁决为 reply 但模型没给可用草稿：当作本轮失败，不发（不伪造内容）
      return { ...base, decidedAction: 'none', blockedReason: 'llm_failed' };
    }
    const safeDraft = sanitizeDraft(draft);
    const sendAt = now();
    const sendResult = send(session, draft, sendAt, deps.emit);
    if (!sendResult.ok) {
      const last = session.lastCustomerVisibleAt;
      const retryAfterSec =
        last == null ? 0 : Math.max(0, Math.ceil((RATE_LIMIT_MS - (sendAt - last)) / 1000));
      return {
        ...base,
        blockedReason: sendResult.blockedReason ?? 'rate_limited',
        retryAfterSec,
      };
    }
    return { ...base, customerVisible: safeDraft };
  }

  return base;
}
