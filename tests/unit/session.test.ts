import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/session/memory-session.js';

describe('MemorySession（T012：新会话默认值）', () => {
  it('新会话默认：active、未结束、计数 0、无客户可见消息、无跟进标记', () => {
    const session = createSession();
    expect(session).toEqual({
      mode: 'active',
      ended: false,
      strikeCount: 0,
      lastCustomerVisibleAt: null,
      followupScheduled: false,
    });
  });

  it('createSession 每次返回独立对象（会话之间不共享状态）', () => {
    const a = createSession();
    const b = createSession();
    a.strikeCount = 1;
    a.mode = 'silent';
    expect(b.strikeCount).toBe(0);
    expect(b.mode).toBe('active');
    expect(a).not.toBe(b);
  });
});
