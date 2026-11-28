import { describe, expect, it } from 'vitest';
import { checkSource, report, type SourceFacts } from './install-source.ts';

const facts = (over: Partial<SourceFacts> = {}): SourceFacts => ({
  here: '/src/agent-canvas', mainCheckout: '/src/agent-canvas', branch: 'main', mainTime: 1000,
  branches: [], ignored: [], allow: false, ...over,
});

describe('install source check', () => {
  it('lets main in the main checkout install when every branch is merged', () => {
    expect(checkSource(facts({ branches: [{ name: 'done', ahead: 0, newest: null }] }))).toEqual({ ok: true, problems: [], notes: [] });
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
    expect(report(v, true, (l) => lines.push(l))).toBe(0);
    expect(lines.join('\n')).toMatch(/WARNING \(overridden\).*feat\/y/);
    const refused: string[] = [];
    expect(report(checkSource({ ...allow, allow: false }), false, (l) => refused.push(l))).toBe(1);
    expect(refused.at(-1)).toMatch(/--allow-unmerged/);
  });
});
