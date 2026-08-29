/**
 * 终端输出格式化：操作者摘要块按 contracts/cli.md 的固定键名渲染，
 * 便于脚本抓取。本文件不打印 `agent:`（客户可见行只能来自 Sender 放行）。
 */

import type { TurnResult } from '../pipeline.js';

export function formatSummary(result: TurnResult): string {
  const lines = [
    '---',
    `intent: ${result.intent ?? 'null'}`,
    `emotion_negative: ${formatBoolOrNull(result.emotionNegative)}`,
    `strike_count: ${result.strikeCount}`,
    `action: ${result.decidedAction}`,
    `visible: ${result.customerVisible != null ? 'yes' : 'no'}`,
    `blocked: ${result.blockedReason ?? '-'}`,
    `mode: ${result.mode}`,
    `ended: ${result.ended}`,
    '---',
  ];
  return lines.join('\n');
}

function formatBoolOrNull(value: boolean | null): string {
  return value == null ? 'null' : String(value);
}

export const HELP_TEXT = [
  '可用元命令（不进意图分类，不算客户消息）：',
  '  /op        切换到坐席（operator）角色',
  '  /customer  切回客户（customer）角色',
  '  /resume    仅坐席角色可用：解除静默会话并清零计数',
  '  /help      显示本帮助',
  '  /quit      退出',
  '客户角色下输入的任何文本（包括字面 /resume）都只当客户消息处理。',
].join('\n');

/** 坐席 /resume 的结果提示（控制路径反馈，不进 Classifier） */
export function formatResumeNote(changed: boolean): string {
  return changed
    ? '已重新激活：mode=active，strike_count=0'
    : 'no-op：会话不在 silent，无需重新激活';
}

/** 坐席角色下非元命令输入的拒绝提示 */
export const OPERATOR_REJECT_TEXT =
  '坐席模式只接受元命令；切回 /customer 才能代客户说话';
