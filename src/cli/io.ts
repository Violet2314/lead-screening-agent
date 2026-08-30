/**
 * 终端 I/O：对话往上滚，输入钉在底行（不整屏清屏）。
 * 本文件不打印客户可见回复前缀；那条路径只在 main 的 emit 里。
 */

import * as readline from 'node:readline';
import { stripTerminalSequences } from '../text/sanitize.js';
import {
  emptyFrame,
  promptOf,
  waitingLines,
  type ChatFrame,
  type CliRole,
} from './view.js';

export type PrintStyle = 'plain' | 'user' | 'agent' | 'meta' | 'warn';

export interface CliIo {
  readonly rl: readline.Interface;
  readonly isTty: boolean;
  print(text: string, style?: PrintStyle): void;
  setBusy(busy: boolean): void;
  setPending(lines: string[]): void;
  setRole(role: CliRole): void;
  consumeEcho(): void;
  refresh(): void;
}

export function createCliIo(streams?: {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
}): CliIo {
  const input = streams?.input ?? process.stdin;
  const output = streams?.output ?? process.stdout;
  const out = output as NodeJS.WriteStream;
  const tty = Boolean(out.isTTY);
  const color = tty && process.env['NO_COLOR'] !== '1';

  let frame: ChatFrame = emptyFrame();
  let footerRows = 0;

  const rl = readline.createInterface({
    input,
    output,
    prompt: promptOf(frame),
    terminal: tty,
  });

  function paint(text: string, style: PrintStyle): string {
    if (!color) return text;
    if (style === 'user') return `\x1b[36m${text}\x1b[0m`;
    if (style === 'agent') return `\x1b[32m${text}\x1b[0m`;
    if (style === 'meta') return `\x1b[2m${text}\x1b[0m`;
    if (style === 'warn') return `\x1b[33m${text}\x1b[0m`;
    return text;
  }

  function columns(): number {
    return typeof out.columns === 'number' && out.columns > 0 ? out.columns : 80;
  }

  function eraseFooter(): void {
    if (!tty || footerRows <= 0) return;
    for (let i = 0; i < footerRows; i += 1) {
      readline.cursorTo(out, 0);
      readline.clearLine(out, 0);
      if (i < footerRows - 1) {
        readline.moveCursor(out, 0, -1);
      }
    }
    footerRows = 0;
  }

  function paintFooter(): void {
    rl.setPrompt(promptOf(frame));
    if (!tty) return;
    const status = waitingLines(frame, columns());
    for (const line of status) {
      out.write(`${paint(line, 'meta')}\n`);
    }
    rl.prompt(true);
    footerRows = status.length + 1;
  }

  function print(text: string, style: PrintStyle = 'plain'): void {
    const safeText = stripTerminalSequences(text);
    const body = safeText.endsWith('\n') ? safeText.slice(0, -1) : safeText;
    const rendered = `${body.split('\n').map((line) => paint(line, style)).join('\n')}\n`;
    if (!tty) {
      output.write(`${body}\n`);
      return;
    }
    eraseFooter();
    out.write(rendered);
    paintFooter();
  }

  function setBusy(busy: boolean): void {
    if (frame.busy === busy) return;
    frame = { ...frame, busy };
    if (tty) {
      eraseFooter();
      paintFooter();
    } else {
      rl.setPrompt(promptOf(frame));
    }
  }

  function setPending(lines: string[]): void {
    frame = { ...frame, pending: [...lines] };
    if (tty) {
      eraseFooter();
      paintFooter();
    }
  }

  function setRole(role: CliRole): void {
    frame = { ...frame, role };
    rl.setPrompt(promptOf(frame));
    if (tty) {
      eraseFooter();
      paintFooter();
    }
  }

  function consumeEcho(): void {
    if (!tty) return;
    const rows = Math.max(footerRows, 1);
    readline.moveCursor(out, 0, -1);
    footerRows = rows;
    eraseFooter();
  }

  function refresh(): void {
    if (tty) {
      eraseFooter();
      paintFooter();
    } else {
      rl.setPrompt(promptOf(frame));
    }
  }

  return {
    rl,
    isTty: tty,
    print,
    setBusy,
    setPending,
    setRole,
    consumeEcho,
    refresh,
  };
}
