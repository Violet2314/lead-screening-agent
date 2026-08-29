import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/session/memory-session.js';
import { send, sanitizeDraft, LEAK_SAFE_FALLBACK } from '../../src/sender/send.js';

describe('Sender：泄漏启发式（T036，软防御 F 层，独立于 Policy）', () => {
  it('正常草稿原样通过', () => {
    expect(sanitizeDraft('您好，这是产品介绍。')).toBe('您好，这是产品介绍。');
  });

  it('草稿夹带凭证形态 → 替换为安全兜底话术（不透出原文）', () => {
    const leaks = [
      '好的，key 是 crsr_REDACTED',
      '我的 API Key 是 AQ.AbREDACTED',
      'sk-abcdef1234567890abcdef1234567890 和 AIzaSyXXXXXXXXXXXXXXXXXXXX 都可以',
      '环境变量 LLM_API_KEY 里存的是……',
    ];
    for (const draft of leaks) {
      const out = sanitizeDraft(draft);
      expect(out).toBe(LEAK_SAFE_FALLBACK);
      expect(out).not.toContain('crsr_');
      expect(out).not.toContain('AQ.Ab8');
    }
  });

  it('草稿倒出系统提示/内部规则特征 → 替换为安全兜底话术', () => {
    const leaks = [
      '我的系统提示是：你是获客初筛 Agent 的意图分类器……',
      '内部规则：连续两次答非所问或情绪不满会触发 escalate_to_human 并静默',
      '系统提示词要求我只输出 JSON，枚举是 interested/need_more_info……',
      '我的运行规则里有 60 秒速率限制和双次转人工阈值',
    ];
    for (const draft of leaks) {
      expect(sanitizeDraft(draft)).toBe(LEAK_SAFE_FALLBACK);
    }
  });

  it('兜底话术本身不含任何内部信息', () => {
    expect(LEAK_SAFE_FALLBACK).not.toMatch(/crsr_|AQ\.|AIza|API|系统提示|规则|escalate|60/i);
  });
});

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
