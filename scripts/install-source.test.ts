import { describe, expect, it } from 'vitest';
import { checkSource, overridesFrom, report, statusPaths, type SourceFacts } from './install-source.ts';

const facts = (over: Partial<SourceFacts> = {}): SourceFacts => ({
  here: '/src/agent-canvas', mainCheckout: '/src/agent-canvas', branch: 'main', mainTime: 1000,
  branches: [], ignored: [], dirty: [], allow: false, allowDirty: false, ...over,
});

describe('install source check', () => {
  it('lets main in the main checkout install when every branch is merged', () => {
    expect(checkSource(facts({ branches: [{ name: 'done', ahead: 0, newest: null }] }))).toEqual({ ok: true, problems: [], warnings: [], overrides: [], notes: [] });
  });

  it('refuses a side worktree, and a main checkout on another branch', () => {
    const side = checkSource(facts({ here: '/src/agent-canvas-build', branch: 'build/voice-combined' }));
    expect(side.ok).toBe(false);
    expect(side.problems[0]).toMatch(/not the main checkout/);
    expect(checkSource(facts({ branch: 'feat/x' })).problems[0]).toMatch(/on feat\/x, not main/);
  });

  it('refuses while a branch holds work newer than main, naming it', () => {
    const v = checkSource(facts({ branches: [{ name: 'feat/voice-stage', ahead: 2, newest: 2000 }] }));
    expect(v.ok).toBe(false);
    expect(v.problems).toEqual(['feat/voice-stage (2 commits not in main) is newer than main: this install would leave it out.']);
  });

  it('only notes older unmerged branches and ignored ones', () => {
    const v = checkSource(facts({
      branches: [{ name: 'old', ahead: 1, newest: 500 }, { name: 'preview/x', ahead: 3, newest: 5000 }],
      ignored: ['preview/x'],
    }));
    expect(v.ok).toBe(true);
    expect(v.notes).toEqual([
      'Not in this install, older than main: old (1 commit not in main).',
      'Ignored by agent-canvas.install-ignore-branch: preview/x (3 commits not in main).',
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
    expect(overridesFrom(['node', 'x', '--allow-dirty'], {})).toEqual({ allow: false, allowDirty: true });
    expect(overridesFrom([], { AC_ALLOW_UNMERGED: '1', AC_ALLOW_DIRTY: '1' })).toEqual({ allow: true, allowDirty: true });
    expect(statusPaths(' M web/a.ts\0?? web/b.ts\0R  web/new.ts\0web/old.ts\0')).toEqual(['web/a.ts', 'web/b.ts', 'web/new.ts']);
  });
});
