import { describe, expect, it } from 'vitest';
import type { ClassifierProposal } from '../../src/classifier/parse.js';
import { runTurn, type TurnDeps } from '../../src/pipeline.js';
import { createSession } from '../../src/session/memory-session.js';

const replyProposal: ClassifierProposal = {
  intent: 'interested',
  emotionNegative: false,
  draftReply: '产品回复',
  proposedAction: 'reply',
};

describe('发送时间不变量', () => {
  it('[defect-probing] 慢分类后必须从实际 emit 时刻开始计算 60 秒窗口', async () => {
    const session = createSession();
    const emitted: Array<{ text: string; at: number }> = [];
    let clock = 0;
    let classifyCalls = 0;
    const deps: TurnDeps = {
      now: () => clock,
      emit: (text) => emitted.push({ text, at: clock }),
      classify: async () => {
        classifyCalls += 1;
        if (classifyCalls === 1) {
          clock = 61_000;
        }
        return replyProposal;
      },
    };

    const first = await runTurn(
      session,
      { kind: 'customer_message', text: '第一问' },
      deps,
    );
    const second = await runTurn(
      session,
      { kind: 'customer_message', text: '紧接着追问' },
      deps,
    );

    expect(first.customerVisible).toBe('产品回复');
    expect(emitted).toEqual([{ text: '产品回复', at: 61_000 }]);
    expect(second.blockedReason).toBe('rate_limited');
    expect(session.lastCustomerVisibleAt).toBe(61_000);
  });
});
