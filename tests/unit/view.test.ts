import { describe, expect, it } from 'vitest';
import { emptyFrame, promptOf, waitingLines } from '../../src/cli/view.js';

describe('对话帧：忙闲与排队', () => {
  it('空闲提示符不含省略号，忙碌时带 …', () => {
    const idle = emptyFrame();
    expect(promptOf(idle)).toBe('customer> ');
    expect(promptOf({ ...idle, busy: true })).toBe('customer …> ');
  });

  it('底栏只列出待发送原文，忙时不另打 …', () => {
    expect(waitingLines(emptyFrame())).toEqual([]);
    expect(waitingLines({ ...emptyFrame(), busy: true })).toEqual([]);
    expect(
      waitingLines({
        ...emptyFrame(),
        busy: true,
        pending: ['我想知道有什么功能', '价格呢'],
      }),
    ).toEqual(['待发送: 我想知道有什么功能', '待发送: 价格呢']);
  });

  it('待发送过长时收成一行，避免撑破底栏行数', () => {
    const long = '功能'.repeat(40);
    const lines = waitingLines({ ...emptyFrame(), pending: [long] }, 20);
    expect(lines).toHaveLength(1);
    const line = lines[0] ?? '';
    expect(line.startsWith('待发送: ')).toBe(true);
    expect(line.length).toBeLessThanOrEqual(20);
    expect(line.endsWith('…')).toBe(true);
  });
});
