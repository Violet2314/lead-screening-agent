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
  const queued =
    frame.pending.length > 0 ? ` 待发送${frame.pending.length}` : '';
  return `${frame.role}${wait}${queued}> `;
}
