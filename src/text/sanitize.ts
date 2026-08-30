const OSC_SEQUENCE = /\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g;
const CSI_SEQUENCE = /(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g;
const UNSAFE_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

export function stripTerminalSequences(text: string): string {
  return text
    .replace(OSC_SEQUENCE, '')
    .replace(CSI_SEQUENCE, '')
    .replace(/\r\n?/g, '\n')
    .replace(UNSAFE_CONTROL, '');
}

export function toSingleLine(text: string): string {
  return stripTerminalSequences(text)
    .replace(/\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
