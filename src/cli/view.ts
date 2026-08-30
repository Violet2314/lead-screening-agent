/**
 * 对话帧：提示符与底部待发送。不负责整屏绘制。
 */

export type CliRole = 'customer' | 'operator';

export interface ChatFrame {
  role: CliRole;
  busy: boolean;
  pending: string[];
}

export function emptyFrame(role: CliRole = 'customer'): ChatFrame {
  return { role, busy: false, pending: [] };
}

export function promptOf(frame: ChatFrame): string {
  const wait = frame.busy ? ' …' : '';
  return `${frame.role}${wait}> `;
}

/**
 * 钉在输入行上方的浅色待发送原文。不进入对话记录，由 I/O 层在页脚擦写。
 * 忙时只用提示符 `customer …>`，对话区不另打 `…`。
 */
export function waitingLines(frame: ChatFrame, width = 80): string[] {
  const col = Number.isFinite(width) && width > 0 ? Math.floor(width) : 80;
  return frame.pending.map((raw) =>
    fitWaitingLine(`待发送: ${collapseSpace(raw)}`, col),
  );
}

function collapseSpace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function fitWaitingLine(text: string, width: number): string {
  if (text.length <= width) return text;
  const keep = Math.max(1, width - 1);
  return `${text.slice(0, keep)}…`;
}
