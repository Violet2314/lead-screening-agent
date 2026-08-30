import { describe, expect, it } from 'vitest';
import { emptyFrame, promptOf } from '../../src/cli/view.js';

describe('对话帧：忙闲与排队', () => {
  it('空闲提示符不含省略号，忙碌时带 …', () => {
    const idle = emptyFrame();
    expect(promptOf(idle)).toBe('customer> ');
    expect(promptOf({ ...idle, busy: true })).toBe('customer …> ');
  });

  it('有未处理句子时提示符带待发送条数', () => {
    expect(
      promptOf({
        ...emptyFrame(),
        busy: true,
        pending: ['我想知道有什么功能'],
      }),
    ).toBe('customer … 待发送1> ');
  });
});
