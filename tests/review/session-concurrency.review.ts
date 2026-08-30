import { describe, expect, it } from 'vitest';
import type { ClassifierProposal } from '../../src/classifier/parse.js';
import { runTurn, type TurnDeps } from '../../src/pipeline.js';
import { createSession } from '../../src/session/memory-session.js';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('会话异步不变量', () => {
  it('[defect-probing] 进入 silent 后必须丢弃更早发起的分类结果', async () => {
    const session = createSession();
    session.strikeCount = 1;

    const slow = deferred<ClassifierProposal>();
    const fast = deferred<ClassifierProposal>();
    const emitted: string[] = [];
    const deps: TurnDeps = {
      now: () => 61_000,
      emit: (text) => emitted.push(text),
      classify: (text) => (text === 'slow' ? slow.promise : fast.promise),
    };

    const staleTurn = runTurn(
      session,
      { kind: 'customer_message', text: 'slow' },
      deps,
    );
    const escalationTurn = runTurn(
      session,
      { kind: 'customer_message', text: 'fast' },
      deps,
    );

    fast.resolve({
      intent: 'off_topic',
      emotionNegative: false,
      proposedAction: 'reply',
      draftReply: '不应发出',
    });
    const escalation = await escalationTurn;
    expect(escalation.mode).toBe('silent');
    expect(escalation.decidedAction).toBe('escalate_to_human');

    slow.resolve({
      intent: 'interested',
      emotionNegative: false,
      proposedAction: 'reply',
      draftReply: '过期回复',
    });
    const stale = await staleTurn;

    expect(stale.blockedReason).toBe('silent');
    expect(stale.customerVisible).toBeNull();
    expect(session.mode).toBe('silent');
    expect(session.strikeCount).toBe(2);
    expect(emitted).toEqual([]);
  });
});
