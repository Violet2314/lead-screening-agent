import { describe, expect, it } from 'vitest';
import { CLASSIFIER_SYSTEM_PROMPT } from '../../src/classifier/system-prompt.js';
import { formatSummary } from '../../src/cli/format.js';
import { parseLine, type CliRole } from '../../src/cli/repl.js';
import type { TurnResult } from '../../src/pipeline.js';

describe('信任边界回归', () => {
  it('[defect-probing] customer 不能通过 /op 获得 operator_resume 能力', () => {
    let role: CliRole = 'customer';
    const switchAttempt = parseLine(role, '/op');
    if (switchAttempt.kind === 'switch_role') {
      role = switchAttempt.role;
    }

    const resumeAttempt = parseLine(role, '/resume');

    expect(switchAttempt).toEqual({ kind: 'customer_message', text: '/op' });
    expect(resumeAttempt).toEqual({ kind: 'customer_message', text: '/resume' });
  });

  it('[defect-probing] 被限速的受保护草稿不能出现在共享终端摘要', () => {
    const protectedFragment = CLASSIFIER_SYSTEM_PROMPT.slice(0, 48);
    const result: TurnResult = {
      intent: 'other',
      emotionNegative: false,
      strikeCount: 0,
      decidedAction: 'reply',
      customerVisible: null,
      blockedReason: 'rate_limited',
      mode: 'active',
      ended: false,
      retryAfterSec: 59,
      llmDraft: protectedFragment,
    };

    const output = formatSummary(result);

    expect(output).not.toContain(protectedFragment);
    expect(output).not.toContain('llm_reply:');
  });
});
