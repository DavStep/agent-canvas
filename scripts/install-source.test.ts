import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkSource, overridesFrom, readFacts, report, statusPaths, type SourceFacts } from './install-source.ts';

const facts = (over: Partial<SourceFacts> = {}): SourceFacts => ({
  here: '/src/agent-canvas', mainCheckout: '/src/agent-canvas', branch: 'dev', mainTime: 1000,
  branches: [], ignored: [], dirty: [], ledger: { entries: [], unreadable: [] }, allow: false, allowDirty: false, allowPending: false, ...over,
});

describe('install source check', () => {
  it('lets dev in the main checkout install when every branch is merged', () => {
    expect(checkSource(facts({ branches: [{ name: 'done', ahead: 0, newest: null }] }))).toEqual({ ok: true, problems: [], warnings: [], overrides: [], notes: [] });
  });

  it('refuses a side worktree, and a main checkout on another branch', () => {
    const side = checkSource(facts({ here: '/src/agent-canvas-build', branch: 'build/voice-combined' }));
    expect(side.ok).toBe(false);
    expect(side.problems[0]).toMatch(/not the main checkout/);
    expect(checkSource(facts({ branch: 'feat/x' })).problems[0]).toMatch(/on feat\/x, not dev/);
  });

  it('refuses while a branch holds work newer than dev, naming it', () => {
    const v = checkSource(facts({ branches: [{ name: 'feat/voice-stage', ahead: 2, newest: 2000 }] }));
    expect(v.ok).toBe(false);
    expect(v.problems).toEqual(['feat/voice-stage (2 commits not in dev) is newer than dev: this install would leave it out.']);
  });

  it('only notes older unmerged branches and ignored ones', () => {
    const v = checkSource(facts({
      branches: [{ name: 'old', ahead: 1, newest: 500 }, { name: 'preview/x', ahead: 3, newest: 5000 }],
      ignored: ['preview/x'],
    }));
    expect(v.ok).toBe(true);
    expect(v.notes).toEqual([
      'Not in this install, older than dev: old (1 commit not in dev).',
      'Ignored by agent-canvas.install-ignore-branch: preview/x (3 commits not in dev).',
    ]);
  });

  it('installs anyway with the override, still saying what is left out', () => {
    const allow = facts({ allow: true, branches: [{ name: 'feat/y', ahead: 1, newest: 2000 }] });
    const v = checkSource(allow);
    expect(v.ok).toBe(true);
    const lines: string[] = [];
    expect(report(v, (l) => lines.push(l))).toBe(0);
    expect(lines.join('\n')).toMatch(/WARNING \(overridden\).*feat\/y/);
    const refused: string[] = [];
    expect(report(checkSource({ ...allow, allow: false }), (l) => refused.push(l))).toBe(1);
    expect(refused.at(-1)).toMatch(/--allow-unmerged/);
  });

  it('refuses to build uncommitted changes to build inputs unless told to', () => {
    const v = checkSource(facts({ dirty: ['web/src/App.tsx', 'server/store.ts'] }));
    expect(v.ok).toBe(false);
    expect(v.problems[0]).toMatch(/2 build inputs have uncommitted changes .*web\/src\/App\.tsx, server\/store\.ts/);
    const lines: string[] = [];
    expect(report(v, (l) => lines.push(l))).toBe(1);
    expect(lines.at(-1)).toMatch(/--allow-dirty/);
    expect(lines.at(-1)).not.toMatch(/--allow-unmerged/);
    // The other override does not let it through; its own does.
    expect(checkSource(facts({ dirty: ['web/a.ts'], allow: true })).ok).toBe(false);
    const allowed = checkSource(facts({ dirty: ['web/a.ts'], allowDirty: true }));
    expect(allowed.ok).toBe(true);
    expect(allowed.warnings[0]).toMatch(/1 build input has uncommitted changes/);
    expect(checkSource(facts({ dirty: Array.from({ length: 10 }, (_, i) => `web/f${i}.ts`) })).problems[0]).toMatch(/f7\.ts, and 2 more/);
  });

  it('reads the overrides and status paths', () => {
    expect(overridesFrom(['node', 'x', '--allow-dirty'], {})).toEqual({ allow: false, allowDirty: true, allowPending: false });
    expect(overridesFrom([], { AC_ALLOW_UNMERGED: '1', AC_ALLOW_DIRTY: '1', AC_ALLOW_PENDING: '1' })).toEqual({ allow: true, allowDirty: true, allowPending: true });
    expect(overridesFrom(['--allow-pending'], {}).allowPending).toBe(true);
    expect(statusPaths(' M web/a.ts\0?? web/b.ts\0R  web/new.ts\0web/old.ts\0')).toEqual(['web/a.ts', 'web/b.ts', 'web/new.ts']);
  });

  it('goes through WORK.txt: refuses a pending entry, a done one not on dev, and an unreadable line', () => {
    const ledger = {
      entries: [
        { branch: 'feat/top-bar', status: 'pending' as const, note: 'planet animation waits on the globe work.' },
        { branch: 'feat/old', status: 'done' as const, note: 'merged.' },
        { branch: 'feat/half', status: 'done' as const, note: 'said done.' },
      ],
      unreadable: [{ line: 7, text: 'feat/x pending' }],
    };
    const branches = [{ name: 'feat/old', ahead: 0, newest: null }, { name: 'feat/half', ahead: 2, newest: 500 }];
    const v = checkSource(facts({ ledger, branches }));
    expect(v.ok).toBe(false);
    expect(v.problems).toEqual([
      'WORK.txt: feat/top-bar is still pending: planet animation waits on the globe work. Finish it and land it on dev, then mark it done (npm run work -- feat/top-bar done "…").',
      'WORK.txt: feat/half is marked done, but 2 commits on it are not in dev: merge it first.',
      'WORK.txt line 7 is not "<branch> | pending|done | <note>": feat/x pending',
    ]);
    expect(v.overrides).toEqual(['--allow-pending']);
    expect(v.notes).toContain('WORK.txt: feat/old is done and on dev.');
    // The other overrides do not let it through; its own does, still naming each.
    expect(checkSource(facts({ ledger, branches, allow: true, allowDirty: true })).ok).toBe(false);
    const allowed = checkSource(facts({ ledger, branches, allowPending: true }));
    expect(allowed.ok).toBe(true);
    expect(allowed.warnings).toHaveLength(3);
  });

  it('rechecks a pending reservation against its worktree and commits on every update', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'install-source-')));
    const checkout = path.join(root, 'checkout');
    const side = path.join(root, 'side checkout');
    const git = (cwd: string, ...args: string[]) => execFileSync('/usr/bin/git', args, { cwd, stdio: 'pipe' });
    const allowed = () => checkSource(readFacts(checkout, false)).ok;
    try {
      git(root, 'init', '-b', 'dev', checkout);
      git(checkout, 'config', 'user.name', 'Test');
      git(checkout, 'config', 'user.email', 'test@example.invalid');
      fs.writeFileSync(path.join(checkout, '.gitignore'), 'node_modules/\n/WORK.txt\n');
      git(checkout, 'add', '.gitignore');
      git(checkout, '-c', 'commit.gpgsign=false', 'commit', '-m', 'Initial');
      git(checkout, 'worktree', 'add', '-b', 'feat/test', side);
      fs.writeFileSync(path.join(checkout, 'WORK.txt'), 'feat/test | pending | reserved\n');
      fs.symlinkSync(checkout, path.join(side, 'node_modules'));
      expect(allowed()).toBe(true);

      fs.writeFileSync(path.join(side, 'draft.ts'), 'export {};');
      expect(allowed()).toBe(false);
      git(side, 'add', 'draft.ts');
      expect(allowed()).toBe(false);
      git(side, '-c', 'commit.gpgsign=false', 'commit', '-m', 'Draft');
      expect(allowed()).toBe(false);
      git(checkout, 'merge', '--ff-only', 'feat/test');
      expect(allowed()).toBe(true);

      fs.appendFileSync(path.join(side, 'draft.ts'), '\n');
      expect(allowed()).toBe(false);
      fs.renameSync(side, path.join(root, 'unavailable'));
      expect(allowed()).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('a done entry whose branch is gone counts as on dev', () => {
    const v = checkSource(facts({ ledger: { entries: [{ branch: 'feat/gone', status: 'done', note: 'merged and deleted.' }], unreadable: [] } }));
    expect(v.ok).toBe(true);
  });
});
