import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  create: vi.fn(),
  send: vi.fn(),
  wait: vi.fn(),
  cancel: vi.fn(),
  close: vi.fn(),
  dispose: vi.fn(),
}));

const gemini = vi.hoisted(() => ({
  fetch: vi.fn(),
}));

vi.mock('@cursor/sdk', () => ({
  Agent: {
    create: sdk.create,
  },
}));

vi.mock('undici', () => ({
  ProxyAgent: class {
    constructor(_uri: string) {}
  },
  fetch: (...args: unknown[]) => gemini.fetch(...args),
}));

import { createClassifier } from '../../src/classifier/llm-client.js';

const proposalJson = JSON.stringify({
  intent: 'interested',
  emotionNegative: false,
  draftReply: '您好',
  proposedAction: 'reply',
});

const finishedResult = {
  id: 'run-1',
  status: 'finished' as const,
  result: proposalJson,
};

const cursorConfig = {
  apiKey: 'crsr_test-key',
  model: 'grok-4.6',
  timeoutMs: 1_000,
  provider: 'cursor' as const,
  proxyUrl: 'http://127.0.0.1:7897',
};

const geminiConfig = {
  apiKey: 'AQ.test-key',
  model: 'gemini-3.6-flash',
  timeoutMs: 1_000,
  provider: 'gemini' as const,
  proxyUrl: 'http://127.0.0.1:7897',
};

function geminiResponse(text: string, status = 200): Response {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] } }],
    }),
    { status, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('Classifier Agent 生命周期', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sdk.create.mockReset();
    sdk.send.mockReset();
    sdk.wait.mockReset();
    sdk.cancel.mockReset();
    sdk.close.mockReset();
    sdk.dispose.mockReset();
    gemini.fetch.mockReset();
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

  it('Cursor 成功完成后清理超时定时器并关闭 Agent', async () => {
    sdk.wait.mockResolvedValue(finishedResult);
    const classifier = createClassifier(cursorConfig);

    await expect(classifier.classify('介绍产品')).resolves.toMatchObject({
      intent: 'interested',
    });

    expect(sdk.dispose).toHaveBeenCalledOnce();
    expect(sdk.close).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('Cursor 超时后取消运行并关闭 Agent', async () => {
    let finishRun!: (value: typeof finishedResult) => void;
    sdk.wait.mockReturnValue(
      new Promise((resolve) => {
        finishRun = resolve;
      }),
    );
    sdk.cancel.mockImplementation(async () => {
      finishRun({ ...finishedResult, status: 'cancelled' as never });
    });
    const classifier = createClassifier(cursorConfig);

    const pending = classifier.classify('介绍产品');
    const rejected = expect(pending).rejects.toThrow('timed out after 1000ms');
    await vi.advanceTimersByTimeAsync(1_000);

    await rejected;
    expect(sdk.cancel).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(sdk.dispose).toHaveBeenCalledOnce());
    expect(sdk.close).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('Gemini 成功后解析 JSON 提议且不创建 Cursor Agent', async () => {
    gemini.fetch.mockResolvedValue(geminiResponse(proposalJson));
    const classifier = createClassifier(geminiConfig);

    await expect(classifier.classify('介绍产品')).resolves.toMatchObject({
      intent: 'interested',
    });

    expect(sdk.create).not.toHaveBeenCalled();
    expect(gemini.fetch).toHaveBeenCalledOnce();
    const [url, init] = gemini.fetch.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(url).toContain('gemini-3.6-flash:generateContent');
    expect(init.headers['x-goog-api-key']).toBe('AQ.test-key');
  });

  it('Gemini HTTP 错误不把密钥写进异常消息', async () => {
    gemini.fetch.mockImplementation(async () =>
      new Response('invalid key AQ.test-key leaked', { status: 401 }),
    );
    const classifier = createClassifier(geminiConfig);
    try {
      await classifier.classify('介绍产品');
      expect.fail('should throw');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).toContain('[REDACTED]');
      expect(message).not.toContain('AQ.test-key');
    }
  });
});
