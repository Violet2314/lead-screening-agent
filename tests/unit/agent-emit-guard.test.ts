import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * T040 守护：客户可见的 `agent:` 行只能来自 Sender 放行的 emit 回调。
 * 静态扫描 src/ 全部源码，字面量 "agent:" 只允许出现在 src/main.ts
 * 的 emit 回调里（该回调只被 src/sender/send.ts 在窗口检查通过后调用）。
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

describe('CLI 不得绕过 Sender 打印客户可见行（T040）', () => {
  it('`agent:` 字面量只出现在 main.ts 的 emit 回调中', () => {
    const srcDir = join(import.meta.dirname, '..', '..', 'src');
    const offenders: string[] = [];
    for (const file of listTsFiles(srcDir)) {
      const content = readFileSync(file, 'utf8');
      if (content.includes('agent:')) {
        offenders.push(file);
      }
    }
    expect(offenders.map((f) => f.replace(/\\/g, '/'))).toEqual([
      expect.stringContaining('src/main.ts'),
    ]);
  });

  it('main.ts 中 `agent:` 的唯一出现位于 emit 回调（交给 Sender 调用）', () => {
    const mainPath = join(import.meta.dirname, '..', '..', 'src', 'main.ts');
    const content = readFileSync(mainPath, 'utf8');
    const occurrences = content.split('agent:').length - 1;
    expect(occurrences).toBe(1);
    // 出现处必须在 emit 回调定义行内
    const emitLine = content
      .split(/\r?\n/)
      .find((line) => line.includes('agent:'));
    expect(emitLine).toContain('emit');
  });
});
