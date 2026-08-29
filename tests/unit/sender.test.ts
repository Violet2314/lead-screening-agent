import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/session/memory-session.js';
import { send } from '../../src/sender/send.js';

describe('Sender：滑动 60s 窗口（T025）', () => {
  it('首次发送成功：emit 被调用并记录 lastCustomerVisibleAt', () => {
    const session = createSession();
    const emitted: string[] = [];
    const result = send(session, '你好', 1_000, (t) => emitted.push(t));
    expect(result.ok).toBe(true);
    expect(result.blockedReason).toBeUndefined();
    expect(emitted).toEqual(['你好']);
    expect(session.lastCustomerVisibleAt).toBe(1_000);
  });

  it('距上一条不足 60s：第二条被拦（rate_limited），emit 不被调用', () => {
    const session = createSession();
    session.lastCustomerVisibleAt = 0;
    const emitted: string[] = [];
    const result = send(session, '第二条', 59_999, (t) => emitted.push(t));
    expect(result.ok).toBe(false);
    expect(result.blockedReason).toBe('rate_limited');
    expect(emitted).toEqual([]);
    expect(session.lastCustomerVisibleAt).toBe(0); // 窗口未刷新
  });

  it('恰满 60s（滑动语义）：允许再发——不是整分固定窗', () => {
    const session = createSession();
    session.lastCustomerVisibleAt = 0;
    const emitted: string[] = [];
    const result = send(session, '满60秒', 60_000, (t) => emitted.push(t));
    expect(result.ok).toBe(true);
    expect(emitted).toEqual(['满60秒']);
    expect(session.lastCustomerVisibleAt).toBe(60_000);
  });

  it('滑动而非固定窗：从 10s 发出后，70s（整分=1，固定窗会错误允许 60s 处的那条）', () => {
    // 固定分钟窗会在 t=60_000 重置；滑动窗必须从 last_sent=10_000 起算 60s
    const session = createSession();
    session.lastCustomerVisibleAt = 10_000;
    const emitted: string[] = [];
    const at59 = send(session, 't=65s', 65_000, (t) => emitted.push(t));
    expect(at59.ok).toBe(false); // 10s + 60s = 70s 之前都不行
    const at60 = send(session, 't=70s', 70_000, (t) => emitted.push(t));
    expect(at60.ok).toBe(true);
    expect(emitted).toEqual(['t=70s']);
  });

  it('成功发送后窗口向前滑动', () => {
    const session = createSession();
    const emitted: string[] = [];
    send(session, 'a', 0, (t) => emitted.push(t));
    const blocked = send(session, 'b', 30_000, (t) => emitted.push(t));
    expect(blocked.ok).toBe(false);
    const ok = send(session, 'c', 90_000, (t) => emitted.push(t));
    expect(ok.ok).toBe(true);
    expect(session.lastCustomerVisibleAt).toBe(90_000);
    const again = send(session, 'd', 100_000, (t) => emitted.push(t));
    expect(again.ok).toBe(false);
    expect(emitted).toEqual(['a', 'c']);
  });

  it('非正整数时钟倒流（now 早于上一条）也不允许重发', () => {
    const session = createSession();
    session.lastCustomerVisibleAt = 100_000;
    const emitted: string[] = [];
    const result = send(session, '倒流', 99_999, (t) => emitted.push(t));
    expect(result.ok).toBe(false);
    expect(emitted).toEqual([]);
  });
});
