import { describe, expect, it } from 'vitest';
import { PassThrough } from 'node:stream';
import { createCliIo } from '../../src/cli/io.js';
import { startRepl } from '../../src/cli/repl.js';
import type { TurnResult } from '../../src/pipeline.js';

function turn(partial: Partial<TurnResult>): TurnResult {
  return {
    intent: 'need_more_info',
    emotionNegative: false,
    strikeCount: 0,
    decidedAction: 'reply',
    customerVisible: null,
    blockedReason: null,
    mode: 'active',
    ended: false,
    retryAfterSec: null,
    llmDraft: null,
    ...partial,
  };
}

describe('REPL 交互顺序（复现现场：先问产品再排队问功能）', () => {
  it('第二条在第一轮结果之后出现，限速时打印开口冷却', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on('data', (c: Buffer | string) => chunks.push(String(c)));

    const io = createCliIo({ input, output });
    expect(io.isTty).toBe(false);

    let n = 0;
    const finished = startRepl({
      io,
      handleTurn: async () => {
        n += 1;
        if (n === 1) {
          await new Promise((r) => setTimeout(r, 60));
          io.print('您好，感谢咨询，请问您更想了解产品的功能、适用场景，还是合作方式？');
          return turn({
            customerVisible: '您好，感谢咨询',
          });
        }
        return turn({
          blockedReason: 'rate_limited',
          retryAfterSec: 36,
          llmDraft: '本会介绍功能，但本轮未发出',
        });
      },
    });

    input.write('你好了解一下你们的产品\n');
    input.write('我想知道有什么功能\n');
    await new Promise((r) => setTimeout(r, 200));
    input.end();
    await finished;

    const text = chunks.join('');
    const iYou1 = text.indexOf('你: 你好了解一下你们的产品');
    const iReply = text.indexOf('您好，感谢咨询');
    const iYou2 = text.indexOf('你: 我想知道有什么功能');
    const iCool = text.indexOf('开口冷却 36s');
    const iLimited = text.indexOf('rate_limited');

    expect(iYou1).toBeGreaterThanOrEqual(0);
    expect(iYou1).toBeLessThan(iReply);
    expect(iReply).toBeLessThan(iYou2);
    expect(iYou2).toBeLessThan(iCool);
    expect(iCool).toBeLessThan(iLimited);
    expect(text).toContain('intent: need_more_info');
    expect(text).toContain('blocked: rate_limited');
    expect(text).toContain('retry_after_s: 36');
    expect(text).not.toContain('llm_reply:');
    expect(n).toBe(2);
  });

  it('stdin 关闭后等待在途轮次和队列处理完成', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const io = createCliIo({ input, output });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let handled = false;
    let finishedResolved = false;

    const finished = startRepl({
      io,
      handleTurn: async () => {
        await gate;
        handled = true;
        return turn({});
      },
    });
    void finished.then(() => {
      finishedResolved = true;
    });

    input.write('排队消息\n');
    input.end();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(finishedResolved).toBe(false);

    release();
    await expect(finished).resolves.toBe(0);
    expect(handled).toBe(true);
  });

  it('stdin 关闭后的在途失败仍向调用方传播', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const io = createCliIo({ input, output });
    let rejectTurn!: (error: Error) => void;
    const turnResult = new Promise<TurnResult>((_resolve, reject) => {
      rejectTurn = reject;
    });

    const finished = startRepl({
      io,
      handleTurn: () => turnResult,
    });
    const rejected = expect(finished).rejects.toThrow('turn failed');

    input.write('触发失败\n');
    input.end();
    await new Promise<void>((resolve) => setImmediate(resolve));
    rejectTurn(new Error('turn failed'));

    await rejected;
  });
});
