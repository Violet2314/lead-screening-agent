import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * T040 守护：客户可见的 `agent:` 行只能来自 Sender 放行的 emit 回调。
 * 静态扫描 src/ 全部源码（剥离注释后），字面量 "agent:" 只允许出现在
 * src/main.ts 的 emit 回调里（该回调只被 src/sender/send.ts 在窗口检查通过后调用）。
 */

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...listTsFiles(full));
    } else if (name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

/** 剥离块注释与行注释，只留实际代码（字符串字面量保留） */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/(^|\s)\/\/.*$/, '$1'))
    .join('\n');
}

describe('CLI 不得绕过 Sender 打印客户可见行（T040）', () => {
  it('代码中 `agent:` 字面量只出现在 main.ts', () => {
    const srcDir = join(import.meta.dirname, '..', '..', 'src');
    const offenders: string[] = [];
    for (const file of listTsFiles(srcDir)) {
      const code = stripComments(readFileSync(file, 'utf8'));
      if (code.includes('agent:')) {
        offenders.push(file);
      }
    }
    expect(offenders.map((f) => f.replace(/\\/g, '/'))).toEqual([
      expect.stringContaining('src/main.ts'),
    ]);
  });

  it('main.ts 中 `agent:` 的唯一出现位于 emit 回调（交给 Sender 调用）', () => {
    const mainPath = join(import.meta.dirname, '..', '..', 'src', 'main.ts');
    const code = stripComments(readFileSync(mainPath, 'utf8'));
    const occurrences = code.split('agent:').length - 1;
    expect(occurrences).toBe(1);
    const emitLine = code
      .split(/\r?\n/)
      .find((line) => line.includes('agent:'));
    expect(emitLine).toContain('emit');
  });
});
