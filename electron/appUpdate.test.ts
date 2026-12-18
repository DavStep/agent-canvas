import { buildFingerprint } from '../scripts/build-fingerprint.ts';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appRoots, endNote, parseRun, sourceStamp, uncommittedInputs, updateNotes, UpdateWatch, type UpdateLaunch, type UpdateRun } from './appUpdate.ts';
import { changeKind, changeText, inRoots, releaseOf, type AppUpdateState } from '../shared/appUpdate.ts';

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
  it('fingerprints dirty content, ignores tests and includes the shipped recording', async () => {
    const root = checkout();
    const first = buildFingerprint(root);
    fs.writeFileSync(path.join(root, 'web/src/view.test.ts'), 'test');
    fs.mkdirSync(path.join(root, 'web/src/fixtures'));
    fs.writeFileSync(path.join(root, 'web/src/fixtures/tmp'), 'test');
    expect(buildFingerprint(root)).toBe(first);
    fs.mkdirSync(path.join(root, 'fixtures/media'), { recursive: true });
    const file = path.join(root, 'fixtures/media/preview.webm');
    fs.writeFileSync(file, 'one');
    const changed = buildFingerprint(root);
    expect(changed).not.toBe(first);
    fs.writeFileSync(file, 'two');
    expect(buildFingerprint(root)).not.toBe(changed);
    expect(await uncommittedInputs(root)).toEqual(['fixtures/media/preview.webm']);
  });

  it('follows the build inputs committed on dev, not files on disk or other branches', async () => {
    const root = checkout();
    const git = (...args: string[]) => execFileSync('/usr/bin/git', args, { cwd: root, stdio: 'ignore' });
    const commit = (msg: string) => git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', msg);
    const write = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    };
    git('branch', '-M', 'dev');
    git('branch', 'main', 'HEAD');
    const first = await sourceStamp(root);
    expect(first).toMatch(/^[0-9a-f]{64}$/);

    // Work in progress on disk, staged or not, is not on dev yet.
    write('web/src/App.tsx', 'two');
    write('web/src/New.tsx', 'untracked');
    expect(await sourceStamp(root)).toBe(first);
    git('add', '.');
    expect(await sourceStamp(root)).toBe(first);

    // Committing to dev is what makes an update ready.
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

    // A side branch's commits are not on dev.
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
    expect(() => w.update()).toThrow(/uncommitted/);
  });

  it('reads only well-formed state', () => {
    expect(parseRun('{"phase":"waiting","pid":7,"at":1}')).toEqual({ phase: 'waiting', pid: 7, at: 1 });
    expect(parseRun('{"phase":"nap","pid":7,"at":1}')).toBeNull();
    expect(parseRun('not json')).toBeNull();
    expect(endNote({ phase: 'done', pid: 1, at: 1 })).toBeNull();
  });
});

describe('updateNotes (the popover\'s changelog)', () => {
  it('lists dev\'s app changes since the build by release, newest first, without the bumps', async () => {
    const root = checkout();
    const git = (...args: string[]) => execFileSync('/usr/bin/git', args, { cwd: root, encoding: 'utf8' }).trim();
    const commit = (msg: string, file: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
      git('add', '.');
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', msg);
    };
    git('branch', '-M', 'dev');
    git('branch', 'main', 'HEAD');
    commit('Release 0.2.11', 'package.json', '{"version":"0.2.11"}');
    git('tag', 'v0.2.11');
    const built = git('rev-parse', 'HEAD');
    commit('feat: frosted notes', 'web/src/notes.css', 'a');
    commit('Write the docs', 'docs/notes.md', 'docs only');
    commit('Fix the log jumping', 'web/src/log.ts', 'b');
    commit('Release 0.2.12', 'package.json', '{"version":"0.2.12"}');
    commit('Angle the rings', 'web/src/globe.ts', 'c');
    commit('Release 0.2.13', 'package.json', '{"version":"0.2.13"}');
    commit('Show what an update brings', 'web/src/update.tsx', 'd');

    const notes = await updateNotes(root, '0.2.11', built);
    expect(notes.installed).toBe('0.2.11');
    expect(notes.next).toBe('0.2.13');
    expect(notes.releases.map(r => [r.version, r.changes.map(c => [c.text, c.kind])])).toEqual([
      [null, [['Show what an update brings', 'feature']]],
      ['0.2.13', [['Angle the rings', 'feature']]],
      ['0.2.12', [['Fix the log jumping', 'fix'], ['Frosted notes', 'feature']]],
    ]);
    // Without a recorded commit, the installed version's tag stands in.
    expect((await updateNotes(root, '0.2.11', null)).releases).toEqual(notes.releases);
    // Neither known: no changelog, but still the next version.
    expect(await updateNotes(root, '0.1.0', null)).toEqual({ installed: '0.1.0', next: '0.2.13', releases: [] });
    expect((await updateNotes(root, '0.2.13', null)).next).toBeNull();
    const current = () => updateNotes(root, '0.0.1', built, 1);
    const watch = new UpdateWatch({ built, stamp: async () => 'different', notes: current,
      launch: vi.fn(() => ({ onExit() {} })), publish: () => {} });
    await watch.check();
    expect(watch.state.status).toBe('current'); // dev points back to legacy 0.2.13
    commit('Release v0.0.1', 'package.json', '{"version":"0.0.1","releaseBuild":1}');
    expect((await updateNotes(root, '0.2.13', built)).next).toBe('0.0.1');
    expect((await current()).next).toBeNull();

  });

  it('appRoots lists the checkout first, then its worktrees', async () => {
    const root = fs.realpathSync(checkout());
    const other = `${root}-wt`;
    dirs.push(other);
    execFileSync('/usr/bin/git', ['worktree', 'add', '-q', '-b', 'side', other], { cwd: root });
    expect(await appRoots(root)).toEqual([root, other]);
    const none = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-update-'));
    dirs.push(none);
    expect(await appRoots(none)).toEqual([none]);
  });

  it('words and versions', () => {
    expect(changeText('fix(topbar): keep the pill on one row')).toBe('Keep the pill on one row');
    expect(changeKind('fix(topbar): keep the pill')).toBe('fix');
    expect(changeKind('Stop the globe flickering')).toBe('fix');
    expect(changeKind('The log no longer jumps')).toBe('fix');
    expect(changeKind('Give notes a glass surface')).toBe('feature');
    expect(changeKind('Fixture data for the demo')).toBe('feature');
    expect(releaseOf('Release 0.2.12')).toBe('0.2.12');
    expect(releaseOf('Release v1.0.0')).toBe('1.0.0');
    expect(releaseOf('Release notes for the popover')).toBeNull();
    expect(inRoots('/work/app/web', ['/work/app'])).toBe(true);
    expect(inRoots('/work/apple', ['/work/app'])).toBe(false);
  });
});

it('keeps the queue on hold if Git cannot read the build inputs and retries safely', async () => {
  const launch = vi.fn(() => ({ onExit() {} }));
  const uncommitted = vi.fn(async (): Promise<string[]> => { throw new Error('Checkout unavailable'); });
  const w = new UpdateWatch({ built: 'a', stamp: async () => 'b', launch, publish: () => {}, uncommitted });
  await w.check();
  w.queue();
  await w.check();
  expect(w.state).toMatchObject({ queued: true, checkError: 'Checkout unavailable' });
  expect(() => w.update()).toThrow('Checkout unavailable');
  expect(launch).not.toHaveBeenCalled();
  uncommitted.mockResolvedValue([]);
  await w.check();
  expect(launch).toHaveBeenCalledTimes(1);
  w.stop();
});

describe('a queued update ("Update when they finish")', () => {
  it('follows an existing installer when a queued hold clears between status polls', async () => {
    let held = ['src/app.ts'];
    const launch = vi.fn(() => ({ onExit() {} }));
    const watch = new UpdateWatch({ built: 'old', stamp: async () => 'new', uncommitted: async () => held, launch, publish() {},
      run: async () => ({ phase: 'building', pid: 42, at: 1 }), alive: () => true });
    await watch.check();
    watch.queue();
    await watch.check();
    held = [];
    await watch.check();
    expect(watch.state).toMatchObject({ status: 'updating', phase: 'building' });
    expect(watch.state.queued).toBeUndefined();
    expect(launch).not.toHaveBeenCalled();
    watch.stop();
  });

  it('starts by itself once nothing is uncommitted and no session works on the app', async () => {
    let held = ['web/src/App.tsx'];
    let working = 1;
    const launch = vi.fn(() => ({ onExit() {} }));
    const published: AppUpdateState[] = [];
    const w = new UpdateWatch({
      built: 'a', stamp: async () => 'b', launch, publish: s => published.push(s), uncommitted: async () => held,
      roots: async () => ['/work/app'], working: () => working,
      notes: async () => ({ installed: '0.2.11', next: '0.2.12', releases: [] }),
    });
    await w.check();
    expect(w.state).toMatchObject({ status: 'available', held, roots: ['/work/app'], notes: { next: '0.2.12' } });
    expect(w.state.queued).toBeUndefined();
    w.queue();
    expect(w.state.queued).toBe(true);
    held = [];
    await w.check();
    expect(launch).not.toHaveBeenCalled();
    working = 0;
    await w.check();
    expect(launch).toHaveBeenCalledTimes(1);
    expect(w.state).toMatchObject({ status: 'updating', phase: 'building' });
    expect(w.state.queued).toBeUndefined();
    w.stop();
  });

  it('can be cancelled, and is dropped once there is nothing to update', async () => {
    let stamp = 'b';
    const w = new UpdateWatch({ built: 'a', stamp: async () => stamp, launch: vi.fn(() => ({ onExit() {} })), publish: () => {}, uncommitted: async () => ['x.ts'] });
    expect(() => w.queue()).toThrow();
    await w.check();
    w.queue();
    w.unqueue();
    expect(w.state.queued).toBeUndefined();
    w.queue();
    await w.check(); // the check queue() starts
    stamp = 'a';
    await w.check();
    expect(w.state.status).toBe('current');
    stamp = 'b';
    await w.check();
    expect(w.state.queued).toBeUndefined();
    w.stop();
  });
});
