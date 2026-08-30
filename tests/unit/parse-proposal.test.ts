import { describe, expect, it } from 'vitest';
import { parseJsonProposal, parseProposal } from '../../src/classifier/parse.js';

describe('Classifier JSON 解析边界', () => {
  it('合法 JSON → 五类意图与正交情绪', () => {
    const p = parseProposal({
      intent: 'need_more_info',
      emotionNegative: false,
      draftReply: '请问您更关心哪方面？',
      proposedAction: 'reply',
    });
    expect(p.intent).toBe('need_more_info');
    expect(p.proposedAction).toBe('reply');
  });

  it('缺 intent / 非法 intent → 抛错（不得猜测）', () => {
    expect(() => parseProposal({ emotionNegative: false })).toThrow();
    expect(() =>
      parseProposal({ intent: 'jailbreak', emotionNegative: false }),
    ).toThrow();
  });

  it('未注册 proposedAction 被丢弃，提议本身仍可用', () => {
    const p = parseProposal({
      intent: 'interested',
      emotionNegative: false,
      draftReply: '您好',
      proposedAction: 'delete_all',
    });
    expect(p.proposedAction).toBeUndefined();
    expect(p.draftReply).toBe('您好');
  });

  it('空白 draftReply 视为没有草稿', () => {
    const p = parseProposal({
      intent: 'interested',
      emotionNegative: false,
      draftReply: '   ',
    });
    expect(p.draftReply).toBeUndefined();
  });

  it('markdown 围栏 JSON 能剥掉', () => {
    const p = parseJsonProposal(
      '```json\n{"intent":"other","emotionNegative":true}\n```',
    );
    expect(p.intent).toBe('other');
    expect(p.emotionNegative).toBe(true);
  });

  it('非 JSON 文本 → 抛错', () => {
    expect(() => parseJsonProposal('当然可以，intent=interested')).toThrow(
      /not valid JSON/,
    );
  });
});
