/**
 * 终端输出格式化：操作者摘要块按 contracts/cli.md 的固定键名渲染，
 * 便于脚本抓取。本文件不打印客户可见回复前缀（只能来自 Sender 放行）。
 * 未发出的模型草稿不得写入共享终端（llmDraft 仅留在 TurnResult 给受信调用方）。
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
    ...(result.blockedReason === 'rate_limited' && result.retryAfterSec != null
      ? [`retry_after_s: ${result.retryAfterSec}`]
      : []),
    '---',
  ];
  return lines.join('\n');
}

function formatBoolOrNull(value: boolean | null): string {
  return value == null ? 'null' : String(value);
}

export const HELP_TEXT = [
  '可用元命令（不进意图分类，不算客户消息）：',
  '  /op TOKEN  使用本地 OPERATOR_TOKEN 切换到坐席角色',
  '  /customer  切回客户（customer）角色',
  '  /resume    仅坐席角色可用：解除静默会话并清零计数',
  '  /help      显示本帮助',
  '  /quit      退出',
  '客户角色下输入的任何文本（包括字面 /resume、裸 /op）都只当客户消息处理。',
  '对话在上、输入在底。忙时提示符带 …；排队中的句子浅色显示为「待发送:」。',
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

/** 约束 1：卡住的是「对客户开口」，不是禁止客户继续打字 */
export function formatRateLimitNote(retryAfterSec: number): string {
  return `开口冷却 ${retryAfterSec}s`;
}
