// The runner over the real queue (RunStore, RunScheduler) with fake sessions: a launched step
// becomes a working card, and the test finishes it with an answer, as a real turn would.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueuedRun } from '../../shared/runs.ts';
import type { SessionView } from '../../shared/types.ts';
import { parseWorkflowText, type Workflow } from '../../shared/workflows.ts';
import { RunScheduler } from '../runs/scheduler.ts';
import { CLOSED_WHILE_STARTING, RunStore } from '../runs/store.ts';
import { BUILTIN_WORKFLOWS } from './defaults.ts';
import { WorkflowRunError, WorkflowRunner } from './runner.ts';

const tempDirs: string[] = [];
async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ac-wf-'));
  tempDirs.push(dir);
  return dir;
}
beforeEach(() => { vi.spyOn(process.stderr, 'write').mockImplementation(() => true); });
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

const FIX = BUILTIN_WORKFLOWS.find((w) => w.id === 'fix-a-bug')!;
const INVESTIGATE = BUILTIN_WORKFLOWS.find((w) => w.id === 'investigate-and-report')!;
const flush = () => new Promise((r) => setTimeout(r, 0));

function card(patch: Partial<SessionView> & { id: string }): SessionView {
  return {
    provider: 'claude', hostId: null, name: patch.id, cwd: '/work/app', folder: 'app', state: 'idle', need: null,
    activity: null, rawStatus: 'idle', stateSince: 0, startedAt: 0, branch: 'main', model: null,
    lastPrompt: null, lastAnswer: null, subagents: [], owner: 'here', ownerNote: null, host: null, ...patch,
  };
}

/** The app around the runner: the queue, the scheduler, cards that the tests move. */
async function world(dir: string | null = null, agent?: SessionView) {
  let t = 1_000_000;
  const now = () => t;
  const sessions = new Map<string, SessionView>();
  const sent: { id: string; text: string; run: QueuedRun }[] = [];
  const stopped: string[] = [];
  let n = 0;
  const store = await RunStore.load(dir ? path.join(dir, 'runs.json') : null, now);
  let runner: WorkflowRunner | null = null;
  const scheduler = new RunScheduler({
    store, now, tickMs: 60_000,
    sessions: () => [...sessions.values()],
    compose: (run) => runner?.compose(run) ?? null,
    launch: async (run, text) => {
      if (run.target.kind === 'new') {
        const id = `s${++n}`;
        sessions.set(id, card({ id, name: run.target.title ?? id, state: 'working', stateSince: t, lastPrompt: text }));
        sent.push({ id, text, run });
        return id;
      }
      if (run.target.kind === 'session') {
        const s = sessions.get(run.target.id)!;
        sessions.set(s.id, { ...s, state: 'working', need: null, interruption: undefined, stateSince: t, lastPrompt: text });
        sent.push({ id: s.id, text, run });
        return s.id;
      }
      throw new Error('no handoffs here');
    },
  });
  runner = await WorkflowRunner.load({
    file: dir ? path.join(dir, 'workflow-runs.json') : null, queue: store, now, agent: () => agent ?? null,
    views: () => scheduler.views(), sessions: () => [...sessions.values()],
    stopTurn: async (id) => { stopped.push(id); },
  });
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      t += 4000; // past the queue's settle and start-grace windows
      scheduler.tick();
      await flush();
      // A send counts once it is on disk, as in the app.
      await store.flush();
      await flush();
      runner!.reconcile();
      await flush();
    }
  };
  const finish = async (id: string, answer: string) => {
    t += 1000;
    const s = sessions.get(id)!;
    sessions.set(id, { ...s, state: 'needs_you', need: 'reply', lastAnswer: answer, stateSince: t });
    await settle();
  };
  const interrupt = async (id: string, kind: 'error' | 'limit' = 'error', resetsAt: number | null = null) => {
    t += 1000;
    const s = sessions.get(id)!;
    sessions.set(id, { ...s, state: 'needs_you', need: 'interrupted', stateSince: t, interruption: { kind, reason: 'cut off', at: t, resetsAt } });
    await settle();
  };
  const view = (id: string) => runner!.views().find((r) => r.id === id)!;
  const step = (id: string, s: string) => view(id).steps.find((x) => x.id === s)!;
  return { store, scheduler, runner: runner!, sessions, sent, stopped, settle, finish, interrupt, view, step, now, advance: (ms: number) => { t += ms; } };
}

describe('WorkflowRunner', () => {
  it('keeps a required review across a skipped intermediate step', async () => {
    const w = await world();
    const workflow = { ...FIX, steps: FIX.steps.map(s => ({ ...s, review: s.id === 'reproduce' })) };
    const run = w.runner.start({ workflow, folder: '/work/app', task: 'Bug', by: 'owner' });
    await w.settle();
    await w.finish('s1', 'Step result: done');
    w.runner.apply({ op: 'skip', run: run.id, step: 'fix' });
    await w.settle();
    expect(w.sent).toHaveLength(1);
    expect(w.step(run.id, 'review').reason).toContain('Waiting for your look');
    w.runner.apply({ op: 'approve', run: run.id, step: 'reproduce' });
    await w.settle();
    expect(w.sent.map(s => s.run.workflow?.step)).toEqual(['reproduce', 'review']);
  });

  it('recovers external prerequisites when retrying a removed first step after relaunch', async () => {
    const dir = await tempDir();
    const a = await world(dir);
    const run = a.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner', after: ['external'] });
    a.store.apply({ type: 'cancelRun', id: run.steps[0]!.queueId! }, 'owner');
    await a.scheduler.stop();
    await a.runner.flush();
    a.runner.dispose();
    const b = await world(dir);
    b.runner.apply({ op: 'retry', run: run.id, step: 'reproduce' });
    expect(b.store.runs().find(r => r.workflow?.step === 'reproduce')?.after).toEqual(['external']);
    await b.scheduler.stop();
    await b.runner.flush();
    b.runner.dispose();
  });

  it('keeps external prerequisites on retry and through consecutive skips in either order', async () => {
    for (const order of [['reproduce', 'fix'], ['fix', 'reproduce']]) {
      const w = await world();
      w.sessions.set('external', card({ id: 'external', state: 'working' }));
      const run = w.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner', after: ['external'] });
      w.store.apply({ type: 'cancelRun', id: run.steps[0]!.queueId! }, 'owner');
      w.runner.apply({ op: 'retry', run: run.id, step: 'reproduce' });
      expect(w.store.runs().find(r => r.workflow?.step === 'reproduce')?.after).toEqual(['external']);
      for (const step of order) w.runner.apply({ op: 'skip', run: run.id, step });
      await w.settle();
      expect(w.sent).toHaveLength(0);
      expect(w.store.runs().find(r => r.workflow?.step === 'review')?.after).toEqual(['external']);
      await w.finish('external', 'Ready');
      expect(w.sent.map(s => s.run.workflow?.step)).toEqual(['review']);
    }
  });

  it('runs steps in sequence, filling each prompt with the task and the answers before it', async () => {
    const w = await world();
    const run = w.runner.start({ workflow: FIX, folder: '/work/app', task: 'Login fails on Safari', by: 'owner' });
    expect(run.steps.map((s) => s.state)).toEqual(['waiting', 'waiting', 'waiting']);
    await w.settle();
    // Only the first step has started.
    expect(w.sent.map((s) => s.run.workflow?.step)).toEqual(['reproduce']);
    expect(w.sent[0]!.text).toContain('Reproduce this bug: Login fails on Safari');
    expect(w.sent[0]!.text).toContain('This is step 1 of 3 (“Reproduce”) of the workflow “Fix a bug”');
    expect(w.step(run.id, 'fix')).toMatchObject({ state: 'waiting', reason: 'Waiting for “Reproduce”' });
    expect(w.step(run.id, 'reproduce').state).toBe('working');

    await w.finish('s1', 'A failing test: safari.test.ts.\nStep result: done');
    expect(w.sent.map((s) => s.run.workflow?.step)).toEqual(['reproduce', 'fix']);
    expect(w.sent[1]!.text).toContain('Result of “Reproduce”:\nA failing test: safari.test.ts.');
    expect(w.sent[1]!.text).not.toContain('Step result: done\n');

    await w.finish('s2', 'Fixed on fix/safari.');
    await w.finish('s3', 'Looks right.\nStep result: done');
    // The review step waits for the owner's look; nothing comes after it, so the run waits too.
    expect(w.step(run.id, 'review')).toMatchObject({ state: 'review', actions: ['approve', 'retry'] });
    expect(w.view(run.id).status).toBe('review');
    w.runner.apply({ op: 'approve', run: run.id, step: 'review' });
    expect(w.view(run.id).status).toBe('done');
  });

  it('runs steps side by side and starts the one after them when both are done', async () => {
    const w = await world();
    const run = w.runner.start({ workflow: INVESTIGATE, folder: '/work/app', task: 'Why is startup slow?', by: 'owner' });
    await w.settle();
    expect(w.sent.map((s) => s.run.workflow?.step).sort()).toEqual(['code', 'history']);
    const code = w.sent.find((s) => s.run.workflow?.step === 'code')!.id;
    const history = w.sent.find((s) => s.run.workflow?.step === 'history')!.id;
    await w.finish(code, 'The splash waits on a sync read.');
    expect(w.sent).toHaveLength(2);
    expect(w.step(run.id, 'report').reason).toBe('Waiting for “Read the history”');
    await w.finish(history, 'Commit abc123 added it.');
    expect(w.sent).toHaveLength(3);
    const report = w.sent[2]!.text;
    expect(report).toContain('Result of “Read the code”:\nThe splash waits on a sync read.');
    expect(report).toContain('Result of “Read the history”:\nCommit abc123 added it.');
  });

  it('replays a confirmed takeover before judging a late Claude answer and preserves the workflow review gate', async () => {
    const dir = await tempDir();
    const a = await world(dir);
    const wf = { ...FIX, steps: [{ ...FIX.steps[0]!, review: true }, { ...FIX.steps[1]!, provider: 'codex' }] };
    const original = a.runner.start({ workflow: wf, folder: '/work/app', task: 'Repair settings', by: 'owner' });
    await a.settle();
    await a.interrupt('s1', 'limit');
    const qa = a.store.runs().find(r => r.workflow?.step === 'fix')!;
    const replacement = 'codex:new';
    const target = { kind: 'new', provider: 'codex', cwd: '/work/app', title: 'Reproduce', model: null, mode: null, effort: null } as const;
    const handoff = a.store.queue({ target, prompt: 'Continue the reproduction', after: [], by: 'owner' },
      { source: 's1', at: a.now(), folder: 'app', waits: [qa.id] });
    await a.store.markStarting(handoff.id);
    await a.store.bindCandidate(handoff.id, replacement);
    await a.store.submitting(handoff.id, replacement);
    await a.finish('s1', 'Late Claude answer.\nStep result: done');
    expect(a.sent).toHaveLength(1);
    await a.runner.flush();
    // Stop the old workflow observer before the queue commit, as if its separate save was lost.
    a.runner.dispose();
    await a.scheduler.stop();
    await a.store.markStarted(handoff.id, replacement);
    const b = await world(dir);
    b.advance(a.now());
    b.sessions.set('s1', a.sessions.get('s1')!);
    b.sessions.set(replacement, card({ id: replacement, provider: 'codex', rawStatus: 'completed', stateSince: b.now(),
      lastAnswer: 'Codex reproduced the migration.\nStep result: done' }));
    try {
      await b.settle();
      expect(b.step(original.id, 'reproduce')).toMatchObject({ state: 'review', sessionId: replacement });
      expect(b.store.run(qa.id)).toMatchObject({ state: 'waiting', after: [replacement], hold: { status: 'waiting' } });
      expect(b.sent).toHaveLength(0);
      b.runner.apply({ op: 'approve', run: original.id, step: 'reproduce' });
      await b.settle();
      expect(b.sent).toHaveLength(1);
      expect(b.sent[0]!.run.id).toBe(qa.id);
      expect(b.sent[0]!.text).toContain('Codex reproduced the migration.');
      expect(b.sent[0]!.text).not.toContain('Late Claude answer');
    } finally { await b.scheduler.stop(); b.runner.dispose(); await b.runner.flush(); }
  });

  it('holds a review step’s downstream until the owner says continue', async () => {
    const reviewFirst: Workflow = { id: 'r', name: 'Look first', description: '', steps: [
      { ...FIX.steps[0]!, review: true },
      { ...FIX.steps[1]!, after: ['reproduce'] },
    ] };
    const w = await world();
    const run = w.runner.start({ workflow: reviewFirst, folder: '/work/app', task: 'Bug', by: 'owner' });
    await w.settle();
    await w.finish('s1', 'Reproduced.');
    expect(w.sent).toHaveLength(1);
    expect(w.step(run.id, 'fix')).toMatchObject({ state: 'waiting', reason: 'Waiting for your look at “Reproduce”' });
    // An agent cannot answer the look: only the owner's apply does, and it is not a tool.
    w.runner.apply({ op: 'approve', run: run.id, step: 'reproduce' });
    await w.settle();
    expect(w.sent).toHaveLength(2);
  });

  it('blocks what comes after a failed step, says why, and lets the owner retry it in the same session', async () => {
    const w = await world();
    const run = w.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner' });
    await w.settle();
    await w.finish('s1', 'I could not.\nStep result: failed: the bug does not show on this machine');
    expect(w.step(run.id, 'reproduce')).toMatchObject({ state: 'failed', reason: 'Failed: the bug does not show on this machine', actions: ['retry', 'skip'] });
    expect(w.step(run.id, 'fix')).toMatchObject({ state: 'blocked', reason: 'Blocked: “Reproduce” failed: the bug does not show on this machine' });
    expect(w.view(run.id)).toMatchObject({ status: 'blocked', reason: '“Reproduce” failed' });
    // The queue shows the hold as the card's wait, in red.
    const fixRun = w.scheduler.views().find((v) => v.workflow?.step === 'fix')!;
    expect(fixRun).toMatchObject({ status: 'blocked', reason: 'Blocked: “Reproduce” failed: the bug does not show on this machine' });
    expect(w.sent).toHaveLength(1);

    w.runner.apply({ op: 'retry', run: run.id, step: 'reproduce' });
    expect(w.step(run.id, 'reproduce').state).toBe('queued');
    // Not judged on the old answer while the retry waits to be sent.
    expect(w.step(run.id, 'fix').state).toBe('waiting');
    await w.settle();
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1]).toMatchObject({ id: 's1' });
    expect(w.sent[1]!.text).toMatch(/^Try this step again/);
    expect(w.sent[1]!.text).toContain('The step is being tried again');
    expect(w.step(run.id, 'reproduce').state).toBe('working');
    await w.finish('s1', 'Reproduced with a Safari user agent.\nStep result: done');
    expect(w.sent.map((s) => s.run.workflow?.step)).toEqual(['reproduce', 'reproduce', 'fix']);
  });

  it('skips a step: the ones after it wait for what it waited for, and are told it was skipped', async () => {
    const w = await world();
    const run = w.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner' });
    await w.settle();
    await w.finish('s1', 'Step result: failed: no repro');
    w.runner.apply({ op: 'skip', run: run.id, step: 'reproduce' });
    await w.settle();
    expect(w.step(run.id, 'reproduce').state).toBe('skipped');
    expect(w.sent.map((s) => s.run.workflow?.step)).toEqual(['reproduce', 'fix']);
    expect(w.sent[1]!.text).toContain('“Reproduce” was skipped');
  });

  it('skips a step that has not started: it never runs and the next waits for the one before it', async () => {
    const w = await world();
    const run = w.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner' });
    await w.settle();
    w.runner.apply({ op: 'skip', run: run.id, step: 'fix' });
    const reviewRun = w.store.runs().find((r) => r.workflow?.step === 'review')!;
    expect(reviewRun.after).toEqual(['s1']);
    await w.finish('s1', 'Reproduced.');
    expect(w.sent.map((s) => s.run.workflow?.step)).toEqual(['reproduce', 'review']);
  });

  it('blocks what comes after an interrupted step until it is retried', async () => {
    const w = await world();
    const run = w.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner' });
    await w.settle();
    await w.interrupt('s1');
    expect(w.step(run.id, 'reproduce')).toMatchObject({ state: 'interrupted', actions: ['retry', 'skip'] });
    expect(w.step(run.id, 'fix')).toMatchObject({ state: 'blocked', reason: 'Blocked: “Reproduce” was interrupted' });
    w.runner.apply({ op: 'retry', run: run.id, step: 'reproduce' });
    await w.settle();
    expect(w.sent.map((s) => s.id)).toEqual(['s1', 's1']);
    await w.finish('s1', 'Done now.');
    expect(w.sent.map((s) => s.run.workflow?.step)).toEqual(['reproduce', 'reproduce', 'fix']);
  });

  it('interrupts exactly the stopped launch once when the session appears after dispatch and a relaunch', async () => {
    const dir = await tempDir();
    const a = await world(dir);
    const run = a.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner' });
    const first = run.steps[0]!.queueId!;
    await a.store.markStarting(first);
    a.runner.apply({ op: 'stop', run: run.id });
    await a.store.markStarted(first, 'late');
    expect(a.step(run.id, 'reproduce').reason).toBe('Stopping…');
    await a.scheduler.stop();
    await a.runner.flush();
    a.runner.dispose();
    const b = await world(dir);
    b.sessions.set('late', card({ id: 'late', state: 'working', stateSince: b.now() }));
    b.runner.reconcile();
    b.runner.apply({ op: 'stop', run: run.id });
    b.runner.reconcile();
    expect(b.stopped).toEqual(['late']);
    await b.scheduler.stop();
    await b.runner.flush();
    b.runner.dispose();
    const c = await world(dir);
    c.sessions.set('late', card({ id: 'late', state: 'working', stateSince: c.now() + 500, lastPrompt: 'Unrelated later message' }));
    c.runner.reconcile();
    expect(c.stopped).toEqual([]);
    await c.scheduler.stop();
    await c.runner.flush();
    c.runner.dispose();
  });

  it('stops a run: its turn is stopped, what was left is taken out of the queue, nothing more starts', async () => {
    const w = await world();
    const run = w.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner' });
    await w.settle();
    w.runner.apply({ op: 'stop', run: run.id });
    expect(w.stopped).toEqual(['s1']);
    await w.finish('s1', 'Stopped midway.');
    expect(w.sent).toHaveLength(1);
    expect(w.store.runs().filter((r) => r.workflow?.run === run.id && r.state !== 'started')).toEqual([]);
    expect(w.view(run.id).status).toBe('stopped');
    expect(w.view(run.id).steps.every((s) => s.actions.length === 0)).toBe(true);
    expect(() => w.runner.apply({ op: 'retry', run: run.id, step: 'fix' })).toThrow(WorkflowRunError);
    w.runner.apply({ op: 'dismiss', run: run.id });
    expect(w.runner.views()).toEqual([]);
  });

  it('refuses an action the step cannot take now, in words', async () => {
    const w = await world();
    const run = w.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner' });
    await w.settle();
    expect(() => w.runner.apply({ op: 'approve', run: run.id, step: 'reproduce' })).toThrow(/cannot be continued now/);
    expect(() => w.runner.apply({ op: 'dismiss', run: run.id })).toThrow(/Stop the run first/);
  });

  it('respects the project’s max running: side-by-side steps take turns', async () => {
    const w = await world();
    w.store.apply({ type: 'setMaxRunning', folder: 'app', max: 1 }, 'owner');
    const run = w.runner.start({ workflow: INVESTIGATE, folder: '/work/app', task: 'Why?', by: 'owner' });
    await w.settle();
    expect(w.sent).toHaveLength(1);
    const other = run.steps.find((s) => s.id !== w.sent[0]!.run.workflow!.step && s.id !== 'report')!;
    expect(w.step(run.id, other.id)).toMatchObject({ state: 'queued', reason: 'Queued: 1 of 1 running in app' });
    await w.finish(w.sent[0]!.id, 'Found it.');
    expect(w.sent).toHaveLength(2);
  });

  it('uses the latest provider reset including the canvas agent', async () => {
    const at = 1_000_000 + 2 * 3_600_000;
    const limited = card({ id: 'agent', state: 'needs_you', need: 'interrupted',
      interruption: { kind: 'limit', reason: 'limit', at: 1, resetsAt: at } });
    const w = await world(null, limited);
    w.sessions.set('other', { ...limited, id: 'other', interruption: { ...limited.interruption!, resetsAt: at - 3_600_000 } });
    const run = w.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner' });
    await w.settle();
    expect(w.step(run.id, 'reproduce').reason).toContain(new Date(at).toTimeString().slice(0, 5));
    w.advance(3_600_000);
    await w.settle();
    expect(w.sent).toHaveLength(0);
  });

  it('waits while its provider’s usage limit holds, and goes on once it resets', async () => {
    const w = await world();
    w.sessions.set('other', card({ id: 'other', state: 'needs_you', need: 'interrupted', stateSince: 1, interruption: { kind: 'limit', reason: 'limit', at: 1, resetsAt: w.now() + 3_600_000 } }));
    const run = w.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner' });
    await w.settle();
    expect(w.sent).toHaveLength(0);
    expect(w.step(run.id, 'reproduce').reason).toMatch(/^Waiting for the Claude usage limit to reset/);
    w.advance(3_600_000);
    await w.settle();
    expect(w.sent).toHaveLength(1);
  });

  it('never starts a step above Auto, or above Strict when the run was started Strict', async () => {
    const w = await world();
    w.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'agent' });
    const targets = w.store.runs().map((r) => r.target);
    expect(targets.every((t) => t.kind === 'new' && t.safety === 'auto' && t.mode === null)).toBe(true);
    expect(w.store.runs().every((r) => r.by === 'agent')).toBe(true);
    const strict = await world();
    strict.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner', safety: 'strict' });
    expect(strict.store.runs().every((r) => r.target.kind === 'new' && r.target.safety === 'strict')).toBe(true);
    // A template that asks for Turbo does not start at all.
    const turbo = { ...FIX, steps: [{ ...FIX.steps[0]!, safety: 'turbo' as never }] };
    expect(() => strict.runner.start({ workflow: turbo, folder: '/work/app', task: 'Bug', by: 'owner' })).toThrow(/Turbo/);
  });

  it('refuses a run with no task', async () => {
    const w = await world();
    expect(() => w.runner.start({ workflow: FIX, folder: '/work/app', task: '  ', by: 'owner' })).toThrow(/for a task/);
    expect(w.store.runs()).toEqual([]);
  });

  it('survives a relaunch: steps, verdicts and the queue come back, and a step caught mid-send can be retried', async () => {
    const dir = await tempDir();
    const a = await world(dir);
    const run = a.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner' });
    await a.settle();
    await a.finish('s1', 'Reproduced.');
    expect(a.sent).toHaveLength(2);
    await a.store.flush();
    await a.runner.flush();

    // The app closes while the review step is being sent.
    const reviewRun = a.store.runs().find((r) => r.workflow?.step === 'review')!;
    const raw = JSON.parse(await fs.readFile(path.join(dir, 'runs.json'), 'utf8'));
    raw.runs = raw.runs.map((r: QueuedRun) => (r.id === reviewRun.id ? { ...r, state: 'starting', hold: undefined } : r));
    await fs.writeFile(path.join(dir, 'runs.json'), JSON.stringify(raw));

    const b = await world(dir);
    for (const [id, s] of a.sessions) b.sessions.set(id, s);
    b.runner.reconcile();
    expect(b.step(run.id, 'reproduce').state).toBe('done');
    expect(b.step(run.id, 'fix')).toMatchObject({ state: 'working', sessionId: 's2' });
    expect(b.step(run.id, 'review')).toMatchObject({ state: 'failed', reason: `Did not start: ${CLOSED_WHILE_STARTING}`, actions: ['retry', 'skip'] });
    b.runner.apply({ op: 'retry', run: run.id, step: 'review' });
    expect(b.store.run(reviewRun.id)!.state).toBe('waiting');
    await Promise.all([a.store.flush(), a.runner.flush(), b.store.flush(), b.runner.flush()]);
  });

  it('a step taken out of the queue by hand can be queued again, and the next one waits for the new card', async () => {
    const w = await world();
    const run = w.runner.start({ workflow: FIX, folder: '/work/app', task: 'Bug', by: 'owner' });
    const fixRun = w.store.runs().find((r) => r.workflow?.step === 'fix')!;
    w.store.apply({ type: 'cancelRun', id: fixRun.id }, 'owner');
    w.runner.reconcile();
    expect(w.step(run.id, 'fix')).toMatchObject({ state: 'failed', reason: 'Taken out of the queue before it started' });
    expect(w.step(run.id, 'review').state).toBe('blocked');
    w.runner.apply({ op: 'retry', run: run.id, step: 'fix' });
    const again = w.store.runs().find((r) => r.workflow?.step === 'fix')!;
    expect(again.id).not.toBe(fixRun.id);
    expect(w.store.runs().find((r) => r.workflow?.step === 'review')!.after).toEqual([`plan:${again.id}`]);
  });

  it('reads a template from its file and runs it', async () => {
    const { draft } = parseWorkflowText('---\nname: Two\n---\n## One\n\nA {{task}}\n\n## Two\n\nB {{steps.one.answer}}\n');
    const w = await world();
    w.runner.start({ workflow: { id: 'two', ...draft }, folder: '/work/app', task: 'x', by: 'owner' });
    await w.settle();
    await w.finish('s1', 'first answer');
    expect(w.sent[1]!.text.startsWith('B first answer')).toBe(true);
  });
});
