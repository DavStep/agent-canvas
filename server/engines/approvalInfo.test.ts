import { expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commandInfo, literalShellSource } from './approvalInfo.ts';

it('decodes a single literal shell word and leaves a dynamic wrapper untouched', () => {
  expect(literalShellSource("/bin/zsh -lc 'echo hello'")).toBe('echo hello');
  expect(literalShellSource("/bin/sh -lc 'echo '\"'\"'test'")).toBe("echo 'test");
  const expansion = '/bin/sh -lc "echo $HOME"';
  expect(literalShellSource(expansion)).toBe(expansion);
  expect(literalShellSource("sh -lc 'ls' && pwd")).toBe("sh -lc 'ls' && pwd");
});

it('reads only the named package script and its hooks from the requested folder', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'approval-test-'));
  try {
    const scripts = { test: 'vitest run', pretest: 'npm run prepare', unused: 'noop' };
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts }));
    const cmd = 'npm test > /tmp/output';
    expect(commandInfo(cmd, cmd, cwd).scripts).toEqual({ test: scripts.test, pretest: scripts.pretest });
    expect(commandInfo('npm test --workspace foo', 'npm test --workspace foo', cwd).scripts).toBeUndefined();
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
