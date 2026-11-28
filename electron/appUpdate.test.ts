import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { endNote, parseRun, sourceStamp, uncommittedInputs, UpdateWatch, type UpdateLaunch, type UpdateRun } from './appUpdate.ts';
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
  it('follows the build inputs committed on main, not files on disk or other branches', async () => {
    const root = checkout();
    const git = (...args: string[]) => execFileSync('/usr/bin/git', args, { cwd: root, stdio: 'ignore' });
    const commit = (msg: string) => git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', msg);
    const write = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    };
    git('branch', '-M', 'main');
    const first = await sourceStamp(root);
    expect(first).toMatch(/^[0-9a-f]{64}$/);

    // Work in progress on disk, staged or not, is not on main yet.
    write('web/src/App.tsx', 'two');
    write('web/src/New.tsx', 'untracked');
    expect(await sourceStamp(root)).toBe(first);
    git('add', '.');
    expect(await sourceStamp(root)).toBe(first);

    // Committing to main is what makes an update ready.
    commit('edit');
    const edited = await sourceStamp(root);
    expect(edited).not.toBe(first);

    // Commits that do not touch build inputs (docs, tests, ignored output) change nothing.
    write('README.md', 'other');
    write('web/src/App.test.ts', 'a test');
    write('web/src/fixtures/x.json', '{}');
    git('add', '.');
    commit('docs and tests');
    expect(await sourceStamp(root)).toBe(edited);

    // A side branch's commits are not on main.
    git('checkout', '-qb', 'side');
    write('web/src/App.tsx', 'three');
    git('add', '.');
    commit('side');
    expect(await sourceStamp(root)).toBe(edited);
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
    expect(w.state).toEqual({ status: 'updating', failed: false, phase: 'building' });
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

describe('uncommittedInputs', () => {
  it('names build inputs with changes not committed, and nothing else', async () => {
    const root = checkout();
    expect(await uncommittedInputs(root)).toEqual([]);
    fs.writeFileSync(path.join(root, 'README.md'), 'edited');
    fs.writeFileSync(path.join(root, 'web/src/App.test.ts'), 'a test');
    expect(await uncommittedInputs(root)).toEqual([]);
    fs.writeFileSync(path.join(root, 'web/src/App.tsx'), 'edited');
    fs.writeFileSync(path.join(root, 'web/src/New.tsx'), 'new');
    expect((await uncommittedInputs(root)).sort()).toEqual(['web/src/App.tsx', 'web/src/New.tsx']);
  });
});

describe('a running update (update-app.sh state file)', () => {
  const setup = (busyNow: () => { title: string; reason: 'turn' | 'approval' | 'question' }[]) => {
    let run: UpdateRun | null = null;
    const replies: string[] = [];
    const quits: boolean[] = [];
    const published: unknown[] = [];
    const w = new UpdateWatch({
      built: 'a', stamp: async () => 'b', launch: () => ({ onExit() {} }), publish: (s) => published.push(s),
      run: async () => run, alive: () => true, reply: (word) => replies.push(word), busy: busyNow, quit: (force) => quits.push(force),
    }, 60_000, 1_000, 1000);
    return { w, replies, quits, published, setRun: (r: UpdateRun | null) => { run = r; } };
  };

  it('shows the sessions it waits for, answers once, and quits by itself when they are idle', async () => {
    let busy = [{ title: 'Fix the login page', reason: 'turn' as const }];
    const t = setup(() => busy);
    await t.w.check();
    t.setRun({ phase: 'building', pid: 42, at: 2000 });
    await t.w.follow();
    expect(t.w.state).toEqual({ status: 'updating', failed: false, phase: 'building' });
    t.setRun({ phase: 'waiting', pid: 42, at: 3000 });
    await t.w.follow();
    await t.w.follow();
    expect(t.w.state).toEqual({ status: 'updating', failed: false, phase: 'waiting', busy });
    expect(t.replies).toEqual(['ack']);
    expect(t.quits).toEqual([]);
    busy = [];
    await t.w.follow();
    await t.w.follow();
    expect(t.quits).toEqual([false]);
  });

  it('Install now quits at once; Cancel tells the script, which ends the run', async () => {
    const t = setup(() => [{ title: 'Fix the login page', reason: 'approval' }]);
    expect(() => t.w.installNow()).toThrow();
    t.setRun({ phase: 'waiting', pid: 42, at: 3000 });
    await t.w.follow();
    t.w.installNow();
    expect(t.quits).toEqual([true]);
    t.w.cancel();
    expect(t.replies).toEqual(['ack', 'cancel']);
    t.setRun({ phase: 'cancelled', pid: 42, at: 4000 });
    await t.w.follow();
    expect(t.w.state).toMatchObject({ status: 'available', failed: false, note: 'Update cancelled.' });
  });

  it('a run put off, refused or failed brings the button back saying why; old news is ignored', async () => {
    const t = setup(() => []);
    t.setRun({ phase: 'put-off', pid: 42, at: 500, note: 'old' });
    await t.w.follow();
    expect(t.w.state.status).toBe('current');
    t.setRun({ phase: 'waiting', pid: 42, at: 2000 });
    t.setRun({ phase: 'put-off', pid: 42, at: 5000, note: 'Sessions were still busy after 30 min.' });
    await t.w.follow();
    expect(t.w.state).toMatchObject({ status: 'available', failed: true, note: 'Sessions were still busy after 30 min.' });
  });

  it('will not start while build inputs have uncommitted changes', async () => {
    const w = new UpdateWatch({ built: 'a', stamp: async () => 'b', launch: vi.fn(() => ({ onExit() {} })), publish: () => {}, uncommitted: async () => ['web/src/App.tsx'] });
    await w.check();
    expect(w.state).toEqual({ status: 'available', failed: false, held: ['web/src/App.tsx'] });
    expect(() => w.update()).toThrow(/Commit/);
  });

  it('reads only well-formed state', () => {
    expect(parseRun('{"phase":"waiting","pid":7,"at":1}')).toEqual({ phase: 'waiting', pid: 7, at: 1 });
    expect(parseRun('{"phase":"nap","pid":7,"at":1}')).toBeNull();
    expect(parseRun('not json')).toBeNull();
    expect(endNote({ phase: 'done', pid: 1, at: 1 })).toBeNull();
  });
});
