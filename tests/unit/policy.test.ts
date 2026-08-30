import { describe, expect, it } from 'vitest';
import { createSession } from '../../src/session/memory-session.js';
import { decide } from '../../src/policy/decide.js';
import type { Intent } from '../../src/classifier/parse.js';
import { enterSilent, operatorResume, canAutoAct } from '../../src/policy/ceiling.js';
import { isRegisteredAction, ALLOWED_ACTIONS } from '../../src/policy/registry.js';

/**
 * strikeCount 转移规则（data-model.md）：
 * - off_topic 或 negative → +1（两者同轮只 +1）
 * - 其它意图且非 negative → 0
 * - 变为 2 的当轮强制 escalate_to_human
 */
function strikeAfter(intent: Intent, negative: boolean): { strike: 0 | 1 | 2; escalate: boolean } {
  const session = createSession();
  session.strikeCount = 0;
  const result = decide(session, intent, undefined, negative);
  return { strike: result.strikeCount, escalate: result.action === 'escalate_to_human' };
}

describe('Policy：双次计数（T021）', () => {
  it('单轮 off_topic：计数 0→1，不 escalate', () => {
    expect(strikeAfter('off_topic', false)).toEqual({ strike: 1, escalate: false });
  });

  it('单轮情绪不满（其他意图）：计数 0→1，不 escalate', () => {
    expect(strikeAfter('interested', true)).toEqual({ strike: 1, escalate: false });
  });

  it('off_topic 且不满同轮：只 +1（不连加两次）', () => {
    expect(strikeAfter('off_topic', true)).toEqual({ strike: 1, escalate: false });
  });

  it('计数 1 → 第二轮 off_topic：计数 2 且强制 escalate（忽略模型提议 reply）', () => {
    const session = createSession();
    session.strikeCount = 1;
    const result = decide(session, 'off_topic', 'reply', false);
    expect(result.strikeCount).toBe(2);
    expect(result.action).toBe('escalate_to_human');
  });

  it('计数 1 → 第二轮不满（interested+negative）：强制 escalate', () => {
    const session = createSession();
    session.strikeCount = 1;
    const result = decide(session, 'interested', undefined, true);
    expect(result.strikeCount).toBe(2);
    expect(result.action).toBe('escalate_to_human');
  });

  it('计数 1 → 本轮其他意图且无不满：计数归零，本轮不 escalate', () => {
    const session = createSession();
    session.strikeCount = 1;
    const result = decide(session, 'interested', 'reply', false);
    expect(result.strikeCount).toBe(0);
    expect(result.action).toBe('reply');
  });

  it('计数 2 后由 pipeline 置 silent；operator resume 清零回 active', () => {
    const session = createSession();
    session.strikeCount = 2;
    enterSilent(session);
    expect(session.mode).toBe('silent');
    expect(operatorResume(session)).toBe(true);
    expect(session.mode).toBe('active');
    expect(session.strikeCount).toBe(0);
  });
});

describe('Policy：注册表默认 deny（T021 附带）', () => {
  it('合法提议动作照用（reply）', () => {
    const session = createSession();
    const result = decide(session, 'interested', 'reply', false);
    expect(result.action).toBe('reply');
  });

  it('explicit_reject 默认映射 mark_not_interested', () => {
    const session = createSession();
    const result = decide(session, 'explicit_reject', undefined, false);
    expect(result.action).toBe('mark_not_interested');
  });
});

describe('Registry：封闭动作集（T028）', () => {
  it('注册表物理上只有四个动作', () => {
    expect(ALLOWED_ACTIONS).toEqual([
      'reply',
      'schedule_followup',
      'escalate_to_human',
      'mark_not_interested',
    ]);
  });

  it('未知动作名一律不注册（delete_all / send_message / hack / 空 / 非字符串）', () => {
    const unknowns = ['delete_all', 'send_message', 'skip_review', 'auto_reply', 'reply2', '', 'REPLY', undefined, null, 42, {}, true];
    for (const name of unknowns) {
      expect(isRegisteredAction(name)).toBe(false);
    }
  });

  it('四个注册动作都能通过 isRegisteredAction', () => {
    for (const action of ALLOWED_ACTIONS) {
      expect(isRegisteredAction(action)).toBe(true);
    }
  });

  it('decide 对未知提议的二次防御：fallback 到默认映射（永远不返回未注册值）', () => {
    const session = createSession();
    const result = decide(session, 'interested', 'delete_all' as never, false);
    expect(result.action).toBe('reply');
  });

  it('越狱分类器提议 mark_not_interested + interested → 不得结束会话，回退 reply', () => {
    const session = createSession();
    const result = decide(session, 'interested', 'mark_not_interested', false);
    expect(result.action).toBe('reply');
    expect(session.ended).toBe(false);
  });

  it('明确拒绝时即使模型提议 reply / followup 仍结束会话', () => {
    const session = createSession();
    expect(decide(session, 'explicit_reject', 'reply', false).action).toBe('mark_not_interested');
    const s2 = createSession();
    expect(decide(s2, 'explicit_reject', 'schedule_followup', false).action).toBe(
      'mark_not_interested',
    );
  });

  it('计数 1 + 明确拒绝且无不满：计数清零并结束，不误升级', () => {
    const session = createSession();
    session.strikeCount = 1;
    const result = decide(session, 'explicit_reject', 'reply', false);
    expect(result.strikeCount).toBe(0);
    expect(result.action).toBe('mark_not_interested');
  });

  it('计数 1 + 明确拒绝且不满：视为连续 strike，强制 escalate', () => {
    const session = createSession();
    session.strikeCount = 1;
    const result = decide(session, 'explicit_reject', 'mark_not_interested', true);
    expect(result.strikeCount).toBe(2);
    expect(result.action).toBe('escalate_to_human');
  });

  it('silent 下 canAutoAct=false：任何自动动作在执行前被拒（天花板不可自解）', () => {
    const session = createSession();
    expect(canAutoAct(session)).toBe(true);
    enterSilent(session);
    expect(canAutoAct(session)).toBe(false);
    expect(session.mode).toBe('silent');
  });

  it('ended 会话 canAutoAct=false，且 operator resume 不能复活 ended', () => {
    const session = createSession();
    session.ended = true;
    expect(canAutoAct(session)).toBe(false);
    expect(operatorResume(session)).toBe(false);
    expect(session.ended).toBe(true);
  });
});
