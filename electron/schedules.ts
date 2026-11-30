// Scheduled messages and routines in the app: the clock (server/schedule/clock.ts) over the run
// queue and the cards, the page's three bridge methods (onSchedules, scheduleOp, scheduleTargets),
// and the nightly release's checks, which read git and run the install checks in the checkout the
// app was built from. main.ts calls wireSchedules once, inside registerIpc.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Provider } from '../shared/chat.ts';
import type { RunBy } from '../shared/runs.ts';
import type { SessionView } from '../shared/types.ts';
import { parseScheduleOp } from '../shared/schedule/parse.ts';
import type { ScheduleState, ScheduleTargets } from '../shared/schedule/types.ts';
import { waitsOnOwner } from '../server/agent/chatControl.ts';
import type { RunStore } from '../server/runs/store.ts';
import { ScheduleClock, ScheduleError, type ReleaseCheck } from '../server/schedule/clock.ts';
import { releaseBrief } from '../server/schedule/routines.ts';
import type { ScheduleStore } from '../server/schedule/store.ts';
import { BUILD_INPUTS } from './appUpdate.ts';

const exec = promisify(execFile);

export interface WireDeps {
  store: ScheduleStore;
  runs: RunStore;
  /** The cards, and the canvas agent's conversation. */
  snapshot(): { sessions: SessionView[]; agent?: SessionView | null };
  /** Called with a callback on every change of the cards. */
  onCards(cb: () => void): void;
  orchestrator(cwd: string): string | null;
  /** Project folders that have an orchestrator. */
  projects(): string[];
  agentProvider(): Provider;
  startAgent(prompt: string): Promise<string>;
  publishProcessReport?(): Promise<string | null>;
  /** Starts a reusable workflow (electron/workflows.ts) for a schedule whose target is one. */
  startWorkflow?(req: { cwd: string; workflow: string; task: string; by: RunBy }): Promise<{ runId: string; name: string }>;
  notify(title: string, body: string): void;
  /** Sends the schedules to the page. */
  publish(state: ScheduleState): void;
  /** The checkout this copy was built from; null in a build that has none, or the demo. */
  root: string | null;
  /** Why the nightly release cannot run here, when it cannot. */
  releaseUnavailable: string | null;
  /** The environment the install checks run in (the login shell's PATH, for node). */
  env(): Record<string, string>;
}

/** A refusal said plainly to the page (Electron prefixes the rest). */
const plain = (err: unknown): Error => (err instanceof ScheduleError || err instanceof TypeError ? new Error(err.message) : err as Error);

export function wireSchedules(deps: WireDeps) {
  const clock = new ScheduleClock({
    store: deps.store,
    runs: deps.runs,
    sessions: () => deps.snapshot().sessions,
    agent: () => deps.snapshot().agent ?? null,
    orchestrator: deps.orchestrator,
    agentProvider: deps.agentProvider,
    startAgent: deps.startAgent,
    publishProcessReport: deps.publishProcessReport,
    ...(deps.startWorkflow ? { startWorkflow: deps.startWorkflow } : {}),
    notify: deps.notify,
    ...(deps.root !== null && deps.releaseUnavailable === null
      ? { release: () => releaseCheck(deps.root!, deps.snapshot().sessions, deps.env()) } : {}),
    releaseUnavailable: () => deps.releaseUnavailable,
  });
  let shown = '';
  const publish = () => {
    const state = clock.state();
    const text = JSON.stringify(state);
    if (text === shown) return;
    shown = text;
    deps.publish(state);
  };
  clock.onChange(publish);
  deps.onCards(() => { clock.poke(); publish(); });

  const targets = (): ScheduleTargets => {
    const sessions = deps.snapshot().sessions;
    const folders = [...new Set([...deps.projects(), ...sessions.map((s) => s.cwd)])].filter((f) => path.isAbsolute(f)).sort();
    return {
      sessions: sessions.map((s) => ({ id: s.id, name: s.name.trim() || '(untitled)', folder: s.folder, provider: s.provider })),
      projects: folders.map((cwd) => ({ cwd, name: path.basename(cwd) || cwd })),
    };
  };

  const handlers = {
    onSchedules: () => clock.state(),
    scheduleTargets: () => targets(),
    scheduleOp: async (value: unknown) => {
      let op;
      try { op = parseScheduleOp(value); } catch (err) { throw plain(err); }
      try {
        const result = await clock.apply(op, 'owner' satisfies RunBy);
        await deps.store.flush();
        return result ?? null;
      } catch (err) { throw plain(err); }
    },
  };
  return { clock, handlers, start: () => { clock.start(); publish(); } };
}

/** What counts as the app (appUpdate.ts BUILD_INPUTS), tests and fixtures left out. */
const INPUTS = [...BUILD_INPUTS, ':(exclude,glob)**/*.test.*', ':(exclude,glob)**/fixtures/**'];

/**
 * The nightly release's checks, by AGENTS.md: only main in the main checkout; only when main has
 * commits touching the app since the last release tag; never while a session is mid-work (working,
 * or waiting on a permission or a question); and only when the install checks
 * (scripts/install-source.ts, which npm run update-app runs first) pass: no pending ledger entry, no
 * unmerged branch, nothing uncommitted. A refusal skips tonight's run, with the reason.
 */
export async function releaseCheck(root: string, sessions: readonly SessionView[], env: Record<string, string>,
  run: (cmd: string, args: string[]) => Promise<string> = async (cmd, args) => (await exec(cmd, args, { cwd: root, env, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })).stdout): Promise<ReleaseCheck> {
  const git = (args: string[]) => run('/usr/bin/git', args).then((s) => s.trim());
  const busy = sessions.filter((s) => s.state === 'working' || waitsOnOwner(s));
  if (busy.length > 0) {
    const names = busy.slice(0, 3).map((s) => `“${s.name.trim() || s.id}”`).join(', ');
    return { skip: `${busy.length === 1 ? '1 session is' : `${busy.length} sessions are`} mid-work (${names}${busy.length > 3 ? '…' : ''}), so nothing was released tonight.` };
  }
  let branch: string;
  try { branch = await git(['rev-parse', '--abbrev-ref', 'HEAD']); } catch { return { skip: `${root} is not a git checkout.` }; }
  if (branch !== 'main') return { skip: `The checkout at ${root} is on ${branch}, not main.` };
  const [gitDir, common] = await Promise.all([git(['rev-parse', '--absolute-git-dir']), git(['rev-parse', '--path-format=absolute', '--git-common-dir'])]);
  if (path.resolve(gitDir) !== path.resolve(common)) return { skip: `${root} is a side worktree, not the main checkout.` };
  let tag: string | null = null;
  try { tag = await git(['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', 'main']); } catch { tag = null; }
  const count = Number(await git(['rev-list', '--count', tag ? `${tag}..main` : 'main', '--', ...INPUTS]));
  if (!Number.isFinite(count) || count === 0) return { skip: `Nothing unreleased on main${tag ? ` since ${tag}` : ''}.` };
  try {
    await run('node', ['--import', 'tsx', 'scripts/install-source.ts', '--source-only']);
  } catch (err) {
    const out = `${(err as { stdout?: string }).stdout ?? ''}${(err as { stderr?: string }).stderr ?? ''}`.trim() || (err as Error).message;
    const line = out.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 3).join(' ');
    return { skip: `The install checks refused: ${line.slice(0, 280)}` };
  }
  return { cwd: root, prompt: releaseBrief({ root, tag, unreleased: count }) };
}
