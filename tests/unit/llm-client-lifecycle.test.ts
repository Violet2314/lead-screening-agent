import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  create: vi.fn(),
  send: vi.fn(),
  wait: vi.fn(),
  cancel: vi.fn(),
  close: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock('@cursor/sdk', () => ({
  Agent: {
    create: sdk.create,
  },
}));

import { createClassifier } from '../../src/classifier/llm-client.js';

const finishedResult = {
  id: 'run-1',
  status: 'finished' as const,
  result: JSON.stringify({
    intent: 'interested',
    emotionNegative: false,
    draftReply: '您好',
    proposedAction: 'reply',
  }),
};

describe('Classifier Agent 生命周期', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sdk.create.mockReset();
    sdk.send.mockReset();
    sdk.wait.mockReset();
    sdk.cancel.mockReset();
    sdk.close.mockReset();
    sdk.dispose.mockReset();
    sdk.create.mockResolvedValue({
      send: sdk.send,
      close: sdk.close,
      [Symbol.for('nodejs.asyncDispose')]: sdk.dispose,
    });
    sdk.send.mockResolvedValue({
      wait: sdk.wait,
      cancel: sdk.cancel,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('成功完成后清理超时定时器并关闭 Agent', async () => {
    sdk.wait.mockResolvedValue(finishedResult);
    const classifier = createClassifier({
      apiKey: 'test-key',
      model: 'grok-4.6',
      timeoutMs: 1_000,
    });

    await expect(classifier.classify('介绍产品')).resolves.toMatchObject({
      intent: 'interested',
    });

    expect(sdk.dispose).toHaveBeenCalledOnce();
    expect(sdk.close).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('超时后取消运行并关闭 Agent', async () => {
    let finishRun!: (value: typeof finishedResult) => void;
    sdk.wait.mockReturnValue(
      new Promise((resolve) => {
        finishRun = resolve;
      }),
    );
    sdk.cancel.mockImplementation(async () => {
      finishRun({ ...finishedResult, status: 'cancelled' as never });
    });
    const classifier = createClassifier({
      apiKey: 'test-key',
      model: 'grok-4.6',
      timeoutMs: 1_000,
    });

    const pending = classifier.classify('介绍产品');
    const rejected = expect(pending).rejects.toThrow('timed out after 1000ms');
    await vi.advanceTimersByTimeAsync(1_000);

    await rejected;
    expect(sdk.cancel).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(sdk.dispose).toHaveBeenCalledOnce());
    expect(sdk.close).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
