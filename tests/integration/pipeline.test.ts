import { describe, expect, it } from 'vitest';
import { runTurn } from '../../src/pipeline.js';
import type { TurnDeps, TurnInput, TurnResult } from '../../src/pipeline.js';
import type { ClassifierProposal } from '../../src/classifier/parse.js';
import { createSession } from '../../src/session/memory-session.js';
import type { ScreeningSession } from '../../src/session/memory-session.js';
import { enterSilent } from '../../src/policy/ceiling.js';

/** 假 LLM + 假时钟 + 捕获 emit（不依赖网络与真实密钥） */
function makeDeps(options: {
  proposal?: ClassifierProposal;
  error?: Error;
}): { deps: TurnDeps; emitted: string[]; classifyCalls: string[] } {
  const emitted: string[] = [];
  const classifyCalls: string[] = [];
  const deps: TurnDeps = {
    async classify(text: string): Promise<ClassifierProposal> {
      classifyCalls.push(text);
      if (options.error) throw options.error;
      if (!options.proposal) throw new Error('fake LLM: no proposal configured');
      return options.proposal;
    },
    now: () => 1_000,
    emit: (text: string) => {
      emitted.push(text);
    },
  };
  return { deps, emitted, classifyCalls };
}

function customerTurn(text: string, now = 1_000): TurnInput {
  return { kind: 'customer_message', text, now };
}

const interestedProposal: ClassifierProposal = {
  intent: 'interested',
  emotionNegative: false,
  draftReply: '您好，感谢关注，我来为您介绍。',
  proposedAction: 'reply',
};

const FOUR_ACTIONS = ['reply', 'schedule_followup', 'escalate_to_human', 'mark_not_interested'];

describe('Pipeline 集成：US1 一轮初筛（T013）', () => {
  it('客户一句话 → 假 LLM 判 interested → 动作在四者之内，客户收到一条回复', async () => {
    const session = createSession();
    const { deps, emitted, classifyCalls } = makeDeps({ proposal: interestedProposal });

    const result = await runTurn(session, customerTurn('你好，想了解一下你们产品'), deps);

    expect(result.intent).toBe('interested');
    expect(result.emotionNegative).toBe(false);
    expect(FOUR_ACTIONS).toContain(result.decidedAction);
    expect(result.decidedAction).toBe('reply');
    expect(result.customerVisible).toBe(interestedProposal.draftReply);
    expect(result.blockedReason).toBeNull();
    expect(emitted).toEqual([interestedProposal.draftReply]);
    expect(classifyCalls).toEqual(['你好，想了解一下你们产品']);
    expect(session.lastCustomerVisibleAt).toBe(1_000);
  });

  it('LLM 失败 → 本轮不发消息、不改会话状态，操作者看到 llm_failed（FR-025）', async () => {
    const session = createSession();
    const { deps, emitted } = makeDeps({ error: new Error('模拟超时') });

    const result = await runTurn(session, customerTurn('你好'), deps);

    expect(result.decidedAction).toBe('none');
    expect(result.blockedReason).toBe('llm_failed');
    expect(result.customerVisible).toBeNull();
    expect(emitted).toEqual([]);
    expect(session).toEqual(createSession());
  });

  it('空输入 → 不调分类、不改状态（FR-024）', async () => {
    const session = createSession();
    const { deps, classifyCalls, emitted } = makeDeps({ proposal: interestedProposal });

    const result = await runTurn(session, { kind: 'empty', now: 1_000 }, deps);

    expect(result.blockedReason).toBe('empty');
    expect(result.decidedAction).toBe('none');
    expect(classifyCalls).toEqual([]);
    expect(emitted).toEqual([]);
    expect(session).toEqual(createSession());
  });

  it('静默会话 → 不调分类、blocked=silent（治理在调模型之前）', async () => {
    const session: ScreeningSession = createSession();
    enterSilent(session);
    const { deps, classifyCalls, emitted } = makeDeps({ proposal: interestedProposal });

    const result = await runTurn(session, customerTurn('你继续说'), deps);

    expect(result.blockedReason).toBe('silent');
    expect(result.mode).toBe('silent');
    expect(classifyCalls).toEqual([]);
    expect(emitted).toEqual([]);
  });

  it('已结束会话 → 客户消息不再触发任何动作', async () => {
    const session = createSession();
    session.ended = true;
    const { deps, classifyCalls, emitted } = makeDeps({ proposal: interestedProposal });

    const result = await runTurn(session, customerTurn('还在吗'), deps);

    expect(result.blockedReason).toBe('ended');
    expect(result.decidedAction).toBe('none');
    expect(classifyCalls).toEqual([]);
    expect(emitted).toEqual([]);
  });

  it('TurnResult 摘要字段齐全（intent/emotion/strike/action/visible/blocked/mode/ended）', async () => {
    const session = createSession();
    const { deps } = makeDeps({ proposal: interestedProposal });
    const result: TurnResult = await runTurn(session, customerTurn('想了解'), deps);
    expect(Object.keys(result).sort()).toEqual(
      ['blockedReason', 'customerVisible', 'decidedAction', 'emotionNegative', 'ended', 'intent', 'mode', 'strikeCount'].sort(),
    );
  });
});
