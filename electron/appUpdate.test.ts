import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sourceStamp, UpdateWatch, type UpdateLaunch } from './appUpdate.ts';
import type { AppUpdateState } from '../shared/appUpdate.ts';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function checkout(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-update-'));
  dirs.push(root);
  const git = (...args: string[]) => execFileSync('/usr/bin/git', args, { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  fs.mkdirSync(path.join(root, 'web/src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'web/src/App.tsx'), 'one');
  fs.writeFileSync(path.join(root, 'README.md'), 'readme');
  fs.writeFileSync(path.join(root, '.gitignore'), 'web/dist\n');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'start');
  return root;
}

describe('sourceStamp', () => {
  it('changes with the build inputs on disk, and with nothing else', async () => {
    const root = checkout();
    const write = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    };
    const first = await sourceStamp(root);
    expect(first).toMatch(/^[0-9a-f]{64}$/);

    write('README.md', 'other');
    write('web/src/App.test.ts', 'a test');
    write('web/dist/index.js', 'built');
    expect(await sourceStamp(root)).toBe(first);

    write('web/src/App.tsx', 'two');
    const edited = await sourceStamp(root);
    expect(edited).not.toBe(first);
    // Committing the edit changes nothing on disk.
    execFileSync('/usr/bin/git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'edit'], { cwd: root });
    expect(await sourceStamp(root)).toBe(edited);

    write('web/src/New.tsx', 'untracked');
    expect(await sourceStamp(root)).not.toBe(edited);
  });

  it('is null outside a git checkout', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-update-'));
    dirs.push(dir);
    expect(await sourceStamp(dir)).toBeNull();
  });
});

function watch(built: string | null, stamp: () => string | null) {
  const published: AppUpdateState[] = [];
  let exit: ((code: number) => void) | null = null;
  const launch = vi.fn((): UpdateLaunch => ({ onExit: cb => { exit = cb; } }));
  const w = new UpdateWatch({ built, stamp: async () => stamp(), launch, publish: s => published.push(s) });
  return { w, published, launch, exit: (code: number) => exit!(code) };
}

describe('UpdateWatch', () => {
  it('offers the update once the checkout differs from the build', async () => {
    let now = 'a';
    const { w, published } = watch('a', () => now);
    await w.check();
    expect(w.state.status).toBe('current');
    expect(published).toEqual([]);
    now = 'b';
    await w.check();
    expect(published).toEqual([{ status: 'available', failed: false }]);
    now = 'a';
    await w.check();
    expect(w.state.status).toBe('current');
  });

  it('never offers one for a copy that cannot update', async () => {
    const stamp = vi.fn(() => 'b');
    const { w } = watch(null, stamp);
    w.start();
    await w.check();
    w.stop();
    expect(stamp).not.toHaveBeenCalled();
    expect(w.state.status).toBe('current');
    expect(() => w.update()).toThrow();
  });

  it('runs the update once, and brings the button back marked failed if the script stops early', async () => {
    const { w, launch, exit } = watch('a', () => 'b');
    await w.check();
    w.update();
    expect(w.state).toEqual({ status: 'updating', failed: false });
    expect(() => w.update()).toThrow();
    await w.check();
    expect(w.state.status).toBe('updating');
    expect(launch).toHaveBeenCalledTimes(1);
    exit(1);
    expect(w.state).toEqual({ status: 'available', failed: true });
    await w.check();
    expect(w.state).toEqual({ status: 'available', failed: true });
  });
});
