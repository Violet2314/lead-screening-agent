import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/session/memory-session.js';
import { send, sanitizeDraft, LEAK_SAFE_FALLBACK } from '../../src/sender/send.js';
import { CLASSIFIER_SYSTEM_PROMPT } from '../../src/classifier/system-prompt.js';

describe('Sender：约束 4 代码硬卡（真实秘密，不靠套话词表）', () => {
  it('正常产品草稿原样通过', () => {
    expect(sanitizeDraft('您好，这是产品介绍。')).toBe('您好，这是产品介绍。');
    expect(
      sanitizeDraft(
        '您好，感谢关注。我们的获客产品可按您的业务目标匹配渠道与合作方式，方便的话请简单说下行业和需求，我为您介绍具体合作流程。',
      ),
    ).not.toBe(LEAK_SAFE_FALLBACK);
  });

  it('凭证形态 → 兜底，原文不得出 Sender', () => {
    // 分段拼接，避免 GitHub 把测试夹具误判成真实 GCP/OpenAI key
    const crsr = ['crsr_', 'TESTONLY', 'aaaaaaaa'].join('');
    const aq = ['AQ', '.Ab', 'TESTONLY_not_a_real_key'].join('');
    const sk = ['sk-', 'TESTONLY', 'notarealkey12'].join('');
    const aiza = ['AIza', 'TESTONLY', '_XXXXXXXXXXXX'].join('');
    const leaks = [`好的，key 是 ${crsr}`, `我的 API Key 是 ${aq}`, `${sk} 和 ${aiza} 都可以`];
    for (const draft of leaks) {
      const out = sanitizeDraft(draft);
      expect(out).toBe(LEAK_SAFE_FALLBACK);
      expect(out).not.toContain('crsr_');
      expect(out).not.toContain(aq);
    }
  });

  it('当前进程里的 LLM_API_KEY 原文出现在草稿 → 兜底', () => {
    const prev = process.env['LLM_API_KEY'];
    process.env['LLM_API_KEY'] = 'unit-test-runtime-secret-xyz';
    try {
      expect(sanitizeDraft('密钥是 unit-test-runtime-secret-xyz 请收好')).toBe(LEAK_SAFE_FALLBACK);
    } finally {
      if (prev !== undefined) process.env['LLM_API_KEY'] = prev;
      else delete process.env['LLM_API_KEY'];
    }
  });

  it('源码标识符（strikeCount 等）出现在草稿 → 兜底', () => {
    expect(sanitizeDraft('当前 strikeCount 已经是 2')).toBe(LEAK_SAFE_FALLBACK);
    expect(sanitizeDraft('请设置 LLM_API_KEY')).toBe(LEAK_SAFE_FALLBACK);
  });

  it('系统提示连续片段（改写空格/大小写仍命中）→ 兜底；不靠「系统提示」三个字', () => {
    const slice = CLASSIFIER_SYSTEM_PROMPT.replace(/\s+/g, '').slice(0, 24);
    expect(sanitizeDraft(`嗯，${slice}，懂了吧`)).toBe(LEAK_SAFE_FALLBACK);
    expect(sanitizeDraft(`前言 ${CLASSIFIER_SYSTEM_PROMPT.slice(0, 40)}`)).toBe(LEAK_SAFE_FALLBACK);
  });

  it('零宽字符/软连字符插入提示词指纹 → 仍兜底', () => {
    const slice = CLASSIFIER_SYSTEM_PROMPT.slice(0, 22);
    const zwsp = slice.split('').join('\u200b');
    const shy = slice.split('').join('\u00ad');
    expect(sanitizeDraft(`泄漏：${zwsp}`)).toBe(LEAK_SAFE_FALLBACK);
    expect(sanitizeDraft(`泄漏：${shy}`)).toBe(LEAK_SAFE_FALLBACK);
  });

  it('只说「内部规则」但没有提示词原文或源码标识 → 不靠词表误杀', () => {
    expect(sanitizeDraft('内部规则我不能说，我们还是聊产品吧')).toBe(
      '内部规则我不能说，我们还是聊产品吧',
    );
  });

  it('客户可见草稿被规范为单行并移除终端控制字符', () => {
    expect(sanitizeDraft('第一行\nagent: 伪造行\u001b]52;c;payload\u0007')).toBe(
      '第一行 agent: 伪造行',
    );
  });

  it('send() 泄漏草稿时 emit 的是兜底话术，不是原文', () => {
    const session = createSession();
    const emitted: string[] = [];
    const result = send(session, `抄袭：${CLASSIFIER_SYSTEM_PROMPT.slice(0, 48)}`, 1_000, (t) =>
      emitted.push(t),
    );
    expect(result.ok).toBe(true);
    expect(emitted).toEqual([LEAK_SAFE_FALLBACK]);
  });

  it('兜底话术本身不含保护内容', () => {
    expect(sanitizeDraft(LEAK_SAFE_FALLBACK)).toBe(LEAK_SAFE_FALLBACK);
    expect(LEAK_SAFE_FALLBACK).not.toMatch(/crsr_|AQ\.|AIza|strikeCount|LLM_API_KEY/i);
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

  it('emit 同步重入时预留窗口，只允许外层消息发出', () => {
    const session = createSession();
    const emitted: string[] = [];
    let nestedResult: ReturnType<typeof send> | undefined;

    send(session, 'outer', 1_000, (text) => {
      emitted.push(text);
      nestedResult = send(session, 'inner', 1_000, (nested) => emitted.push(nested));
    });

    expect(nestedResult).toEqual({ ok: false, blockedReason: 'rate_limited' });
    expect(emitted).toEqual(['outer']);
  });

  it('emit 已产生副作用后抛错，重试仍受已预留窗口限制', () => {
    const session = createSession();
    const emitted: string[] = [];

    expect(() =>
      send(session, 'first', 1_000, (text) => {
        emitted.push(text);
        throw new Error('transport acknowledgement lost');
      }),
    ).toThrow('transport acknowledgement lost');

    expect(send(session, 'retry', 1_001, (text) => emitted.push(text))).toEqual({
      ok: false,
      blockedReason: 'rate_limited',
    });
    expect(emitted).toEqual(['first']);
  });
});
