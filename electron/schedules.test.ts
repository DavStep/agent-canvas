import { describe, expect, it } from 'vitest';
import type { SessionView } from '../shared/types.ts';
import { releaseCheck } from './schedules.ts';

const ROOT = '/Users/me/agent-canvas';
function card(patch: Partial<SessionView> & { id: string }): SessionView {
  return {
    provider: 'claude', hostId: null, name: patch.id, cwd: ROOT, folder: 'agent-canvas', state: 'idle', need: null, activity: null, rawStatus: 'idle',
    stateSince: 0, startedAt: 0, branch: 'main', model: null, lastPrompt: null, lastAnswer: null, subagents: [], owner: 'here', ownerNote: null, host: null, ...patch,
  };
}

/** A git and node that answer as told, and remember what was run. */
function fake(answers: { branch?: string; gitDir?: string; tag?: string | null; unreleased?: number; installRefuses?: string }) {
  const calls: string[] = [];
  const run = async (cmd: string, args: string[]) => {
    calls.push(`${cmd === '/usr/bin/git' ? 'git' : cmd} ${args.join(' ')}`);
    if (cmd === 'node') {
      if (answers.installRefuses) throw Object.assign(new Error('exit 1'), { stdout: '', stderr: answers.installRefuses });
      return 'ok';
    }
    if (args[0] === 'rev-parse' && args[1] === '--abbrev-ref') return `${answers.branch ?? 'main'}\n`;
    if (args[1] === '--absolute-git-dir') return answers.gitDir ?? `${ROOT}/.git`;
    if (args[1] === '--path-format=absolute') return `${ROOT}/.git`;
    if (args[0] === 'describe') { if (answers.tag === null) throw new Error('no tags'); return answers.tag ?? 'v0.2.27'; }
    if (args[0] === 'rev-list') return String(answers.unreleased ?? 3);
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  return { run, calls };
}

describe('the nightly release\'s checks', () => {
  it('pass: the brief names the checkout and the rules, never an --allow flag to use', async () => {
    const f = fake({});
    const r = await releaseCheck(ROOT, [card({ id: 'a' })], {}, f.run);
    expect(r).toMatchObject({ cwd: ROOT });
    const prompt = (r as { prompt: string }).prompt;
    expect(prompt).toMatch(/3 unreleased commits touching the app since v0\.2\.27/);
    expect(prompt).toMatch(/npm run update-app with no flags\. Never pass --allow-pending, --allow-unmerged or --allow-dirty/);
    expect(f.calls).toContain('node --import tsx scripts/install-source.ts --source-only');
    expect(f.calls.some((c) => c.includes('rev-list --count v0.2.27..main --'))).toBe(true);
  });

  it('skips while a session is mid-work, before touching git', async () => {
    const f = fake({});
    const r = await releaseCheck(ROOT, [card({ id: 'a', name: 'Fix login', state: 'working' }), card({ id: 'b', state: 'needs_you', need: 'permission' })], {}, f.run);
    expect(r).toEqual({ skip: '2 sessions are mid-work (“Fix login”, “b”), so nothing was released tonight.' });
    expect(f.calls).toEqual([]);
  });

  it('skips off main, in a side worktree, with nothing unreleased, and when the install checks refuse', async () => {
    expect(await releaseCheck(ROOT, [], {}, fake({ branch: 'feat/x' }).run)).toEqual({ skip: `The checkout at ${ROOT} is on feat/x, not main.` });
    expect(await releaseCheck(ROOT, [], {}, fake({ gitDir: `${ROOT}/.git/worktrees/x` }).run)).toEqual({ skip: `${ROOT} is a side worktree, not the main checkout.` });
    expect(await releaseCheck(ROOT, [], {}, fake({ unreleased: 0 }).run)).toEqual({ skip: 'Nothing unreleased on main since v0.2.27.' });
    expect(await releaseCheck(ROOT, [], {}, fake({ installRefuses: 'Refusing: WORK.txt has pending work\nfeat/x | pending | half done' }).run))
      .toEqual({ skip: 'The install checks refused: Refusing: WORK.txt has pending work feat/x | pending | half done' });
  });
});
