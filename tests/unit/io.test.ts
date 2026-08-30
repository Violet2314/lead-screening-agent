import { describe, expect, it } from 'vitest';
import { PassThrough } from 'node:stream';
import { createCliIo } from '../../src/cli/io.js';

describe('CliIo 非 TTY 打印', () => {
  it('print 写出文本并补换行，不抛错', () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on('data', (c: Buffer | string) => chunks.push(String(c)));
    const io = createCliIo({ input, output });
    expect(io.isTty).toBe(false);
    io.print('hello');
    io.print('world\n');
    expect(chunks.join('')).toBe('hello\nworld\n');
    io.rl.close();
  });
});
