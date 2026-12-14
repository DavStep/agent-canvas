import fs from 'node:fs/promises';
import { ProcessReports } from '../agent/processReports.ts';
import { CANVAS_TOOLS, type CanvasApi } from '../agent/tools.ts';
import { demoUsageSummary } from '../usage/demo.ts';
import { applyLayoutOp } from '../layoutOps.ts';
import type { Layout } from '../../shared/types.ts';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionView } from '../../shared/types.ts';
import { wallDate } from '../../shared/schedule/cron.ts';
import { parseScheduleOp } from '../../shared/schedule/parse.ts';
import type { ScheduleDraft } from '../../shared/schedule/types.ts';
import { evaluate } from '../runs/evaluate.ts';
import { RunStore } from '../runs/store.ts';
import { ScheduleClock, ScheduleError, type ClockDeps } from './clock.ts';
import { ScheduleStore } from './store.ts';

const ZONE = 'Asia/Yerevan';
const HOUR = 3_600_000;
const MIN = 60_000;
/** Sun 29 Nov 2026, 12:00 in Yerevan. */
const T0 = Date.parse('2026-11-29T08:00:00Z');

const tempDirs: string[] = [];
/** Every clock and queue a test made, stopped and written out before its folder goes. */
const open: { stop(): Promise<void> }[] = [];
async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ac-schedules-'));
  tempDirs.push(dir);
  return dir;
}
beforeEach(() => { vi.spyOn(process.stderr, 'write').mockImplementation(() => true); });
afterEach(async () => {
  await Promise.all(open.splice(0).map((o) => o.stop()));
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

function card(patch: Partial<SessionView> & { id: string }): SessionView {
  return {
    provider: 'claude', hostId: null, name: patch.id, cwd: '/work/app', folder: 'app', state: 'idle', need: null,
    activity: null, rawStatus: 'idle', stateSince: 0, startedAt: 0, branch: 'main', model: null,
    lastPrompt: null, lastAnswer: null, subagents: [], owner: 'here', ownerNote: null, host: null, ...patch,
  };
}

/** A clock the tests move by hand, a run queue and a schedule clock over them. */
async function setup(opts: { sessions?: SessionView[]; dir?: string; deps?: Partial<ClockDeps> } = {}) {
  let t = opts.deps?.now?.() ?? T0;
  const now = () => t;
  const sessions = { list: opts.sessions ?? [card({ id: 'a', name: 'Fix login' })] };
  const runs = await RunStore.load(opts.dir ? path.join(opts.dir, 'runs.json') : null, now);
  const store = await ScheduleStore.load(opts.dir ? path.join(opts.dir, 'schedules.json') : null);
  const notify = vi.fn();
  const startAgent = vi.fn(async () => 'agent-1');
  const clock = new ScheduleClock({
    store, runs, sessions: () => sessions.list, agentProvider: () => 'claude', startAgent, notify, now, zone: () => ZONE, timers: false,
    orchestrator: (cwd) => (cwd === '/work/app' ? 'orch-1' : null),
    ...opts.deps, ...(opts.deps?.now ? {} : { now }),
  });
  clock.start();
  open.push({ stop: async () => { await clock.stop(); await runs.flush(); } });
  await clock.tick();
  return { clock, store, runs, sessions, notify, startAgent, now, advance: (ms: number) => { t += ms; }, set: (at: number) => { t = at; } };
}

const toA = (when: ScheduleDraft['when'], extra: Partial<ScheduleDraft> = {}): ScheduleDraft =>
  ({ target: { kind: 'session', id: 'a' }, prompt: 'Run the tests', when, ...extra });

const limitHit = (resetsAt: number, at = T0): Partial<SessionView> => ({
  state: 'needs_you', need: 'interrupted', interruption: { kind: 'limit', reason: 'usage limit', at, resetsAt },
});

describe('a one-off schedule', () => {
  it('does not dispatch when saving the next occurrence fails', async () => {
    const t = await setup();
    const s = t.clock.create(toA({ kind: 'once', at: T0 + HOUR }), 'owner');
    vi.spyOn(t.store, 'flush').mockRejectedValueOnce(new Error('disk full'));
    t.advance(HOUR);
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(0);
    expect(t.store.get(s.id)?.history[0]).toMatchObject({ outcome: 'failed', detail: expect.stringContaining('save') });
  });

  it('waits for its time, then queues once through the run queue and records the chat', async () => {
    const t = await setup();
    const s = t.clock.create(toA({ kind: 'once', at: T0 + HOUR }), 'owner');
    expect(s.nextAt).toBe(T0 + HOUR);
    t.advance(HOUR - 1);
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(0);
    t.advance(1);
    await t.clock.tick();
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(1);
    const run = t.runs.runs()[0]!;
    expect(run).toMatchObject({ target: { kind: 'session', id: 'a' }, prompt: 'Run the tests', after: [], by: 'owner' });
    const after = t.store.get(s.id)!;
    expect(after).toMatchObject({ done: true, nextAt: null });
    expect(after.history[0]).toMatchObject({ outcome: 'queued', late: false, manual: false, runId: run.id, sessionId: 'a' });
    // The queue sends it: the history says sent.
    await t.runs.markStarting(run.id);
    await t.runs.markStarted(run.id, 'a');
    expect(t.store.get(s.id)!.history[0]).toMatchObject({ outcome: 'sent', sessionId: 'a', detail: 'Sent to “Fix login”' });
  });

  it('refuses a time that has passed, a chat not on the canvas, and an empty message', async () => {
    const t = await setup();
    expect(() => t.clock.create(toA({ kind: 'once', at: T0 - 1 }), 'owner')).toThrow(/passed/);
    expect(() => t.clock.create({ ...toA({ kind: 'once', at: T0 + HOUR }), target: { kind: 'session', id: 'gone' } }, 'owner')).toThrow(/No chat/);
    expect(() => t.clock.create(toA({ kind: 'once', at: T0 + HOUR }, { prompt: '  ' }), 'owner')).toThrow(ScheduleError);
    expect(() => t.clock.create(toA({ kind: 'cron', cron: '* * * * *' }), 'owner')).toThrow(/5 minutes/);
  });
});

describe('a recurring schedule', () => {
  it('every weekday at 09:00 runs each weekday in the owner\'s zone and carries on', async () => {
    const t = await setup();
    const s = t.clock.create(toA({ kind: 'cron', cron: '0 9 * * 1-5' }), 'owner');
    // Sunday noon: next is Monday 09:00 in Yerevan.
    expect(s.nextAt).toBe(Date.parse('2026-11-30T05:00:00Z'));
    t.set(s.nextAt!);
    await t.clock.tick();
    const first = t.store.get(s.id)!;
    expect(first.history).toHaveLength(1);
    expect(first.done).toBe(false);
    expect(first.nextAt).toBe(Date.parse('2026-12-01T05:00:00Z'));
    // The first run was delivered; the next goes too.
    const r1 = t.runs.runs()[0]!;
    await t.runs.markStarting(r1.id);
    await t.runs.markStarted(r1.id, 'a');
    t.set(first.nextAt!);
    await t.clock.tick();
    expect(t.store.get(s.id)!.history).toHaveLength(2);
    expect(t.runs.runs().filter((r) => r.state === 'waiting')).toHaveLength(1);
  });

  it('skips a run while the last one still waits in the queue, so nothing piles up', async () => {
    const t = await setup({ sessions: [card({ id: 'a', state: 'working' })] });
    const s = t.clock.create(toA({ kind: 'cron', cron: '0 * * * *' }), 'owner');
    t.set(s.nextAt!);
    await t.clock.tick();
    t.set(t.store.get(s.id)!.nextAt!);
    await t.clock.tick();
    const h = t.store.get(s.id)!.history;
    expect(h.map((r) => r.outcome)).toEqual(['skipped', 'queued']);
    expect(t.runs.runs()).toHaveLength(1);
  });
});

describe('missed runs across a relaunch', () => {
  it('a recurring run due while the app was closed runs once on launch, says it was late, then carries on', async () => {
    const dir = await tempDir();
    const first = await setup({ dir });
    const s = first.clock.create(toA({ kind: 'cron', cron: '0 2 * * *' }), 'owner');
    await first.clock.stop();
    await first.store.flush();
    // Closed for three nights: 02:00 came round three times.
    const reopen = Date.parse('2026-12-02T08:00:00Z');
    const second = await setup({ dir, deps: { now: () => reopen } });
    await second.clock.tick();
    const after = second.store.get(s.id)!;
    expect(after.history).toHaveLength(1);
    expect(after.history[0]).toMatchObject({ late: true, outcome: 'queued', dueAt: Date.parse('2026-11-29T22:00:00Z') });
    expect(second.runs.runs()).toHaveLength(1);
    // The next is tomorrow's 02:00, not one of the missed ones.
    const next = wallDate(after.nextAt!, ZONE);
    expect([next.d, next.hour]).toEqual([3, 2]);
  });

  it('a one-off due while closed runs once, late', async () => {
    const dir = await tempDir();
    const first = await setup({ dir });
    const s = first.clock.create(toA({ kind: 'once', at: T0 + HOUR }), 'owner');
    await first.clock.stop();
    const second = await setup({ dir, deps: { now: () => T0 + 5 * HOUR } });
    await second.clock.tick();
    expect(second.store.get(s.id)!).toMatchObject({ done: true });
    expect(second.store.get(s.id)!.history).toHaveLength(1);
    expect(second.store.get(s.id)!.history[0]!.late).toBe(true);
  });

  it('its next time is on disk before the send begins, so a quit mid-send never sends it twice', async () => {
    const dir = await tempDir();
    let release: (id: string) => void = () => {};
    const t = await setup({ dir, deps: { startAgent: () => new Promise<string>((resolve) => { release = resolve; }) } });
    const s = t.clock.create({ target: { kind: 'agent' }, prompt: 'Summary', when: { kind: 'once', at: T0 + MIN } }, 'owner');
    t.advance(MIN);
    const going = t.clock.tick();
    await new Promise((r) => setTimeout(r, 20));
    const onDisk = JSON.parse(await fs.readFile(path.join(dir, 'schedules.json'), 'utf8'));
    expect(onDisk.schedules.find((x: { id: string }) => x.id === s.id)).toMatchObject({ done: true, nextAt: null });
    release('agent-7');
    await going;
    expect(t.store.get(s.id)!.history[0]).toMatchObject({ outcome: 'sent', sessionId: 'agent-7' });
  });
});

describe('usage limits', () => {
  it('rejects unsupported reset triggers on create and edit and surfaces old records for correction', async () => {
    const t = await setup();
    const target = { kind: 'workflow', workflow: 'fix-a-bug', cwd: '/work/app' } as const;
    const when = { kind: 'limitReset', repeat: false } as const;
    expect(() => t.clock.create(toA(when, { target }), 'owner')).toThrow(/reset/i);
    const s = t.clock.create(toA({ kind: 'once', at: T0 + HOUR }, { target }), 'owner');
    expect(() => t.clock.update(s.id, { when })).toThrow(/reset/i);
    t.store.patch(s.id, { when, armedAt: T0, nextAt: null });
    await t.clock.tick();
    expect(t.clock.views()[0]).toMatchObject({ status: 'paused', pausedReason: expect.stringMatching(/reset/i), history: [] });
    expect(() => t.clock.pause(s.id, false)).toThrow(/reset/i);
    t.clock.update(s.id, { when: { kind: 'once', at: T0 + HOUR } });
    t.clock.pause(s.id, false);
    expect(t.clock.views()[0]?.status).toBe('scheduled');
    expect(t.clock.views()[0]?.armedAt).toBeUndefined();
  });

  it('wakes a held occurrence at the latest provider reset, including the coordinator, without polling every 250ms', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const agent = card({ id: 'agent', ...limitHit(T0 + 30_000) });
      const t = await setup({ sessions: [card({ id: 'a' }), card({ id: 'cut', ...limitHit(T0 + 10_000) }),
        card({ id: 'codex', provider: 'codex', ...limitHit(T0 + HOUR) })], deps: { timers: true, agent: () => agent } });
      const tick = vi.spyOn(t.clock, 'tick');
      t.clock.create(toA({ kind: 'once', at: T0 + 1000 }), 'owner');
      t.advance(1000);
      await t.clock.tick();
      expect(t.clock.views()[0]?.limitResetsAt).toBe(T0 + 30_000);
      tick.mockClear();
      await vi.advanceTimersByTimeAsync(28_000);
      expect(tick).not.toHaveBeenCalled();
      t.advance(30_000);
      await vi.advanceTimersByTimeAsync(1200);
      await t.clock.tick();
      expect(t.runs.runs()).toHaveLength(1);
      await t.clock.stop();
    } finally { vi.useRealTimers(); }
  });

  it('a due run waits while a limit holds its provider, then goes once at the reset', async () => {
    const t = await setup({ sessions: [card({ id: 'a' }), card({ id: 'cut', ...limitHit(T0 + 3 * HOUR) })] });
    const s = t.clock.create(toA({ kind: 'cron', cron: '0 * * * *' }), 'owner');
    t.set(s.nextAt!);
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(0);
    expect(t.clock.views().find((v) => v.id === s.id)).toMatchObject({ status: 'waiting-limit', limitResetsAt: T0 + 3 * HOUR });
    // Another hour comes round while it waits: still nothing sent.
    t.advance(HOUR + 30 * MIN);
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(0);
    t.set(T0 + 3 * HOUR + 1);
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(1);
    expect(t.store.get(s.id)!.history).toHaveLength(1);
    expect(t.store.get(s.id)!.history[0]).toMatchObject({ waitedForLimit: true, late: false });
    expect(t.store.get(s.id)!.heldSince).toBeUndefined();
  });

  it('a limit on another provider does not hold it', async () => {
    const t = await setup({ sessions: [card({ id: 'a' }), card({ id: 'cut', provider: 'codex', ...limitHit(T0 + 3 * HOUR) })] });
    t.clock.create(toA({ kind: 'once', at: T0 + MIN }), 'owner');
    t.advance(MIN);
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(1);
  });

  it('"when the usage limit resets" arms on a limit and runs once it resets', async () => {
    const t = await setup();
    const s = t.clock.create(toA({ kind: 'limitReset', repeat: false }), 'owner');
    expect(s.nextAt).toBeNull();
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(0);
    t.sessions.list = [card({ id: 'a' }), card({ id: 'cut', ...limitHit(T0 + HOUR) })];
    await t.clock.tick();
    expect(t.store.get(s.id)!.armedAt).toBe(T0);
    t.set(T0 + HOUR + 1);
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(1);
    expect(t.store.get(s.id)!).toMatchObject({ done: true });
  });

  it('a reset trigger follows its chosen provider and dispatches only once', async () => {
    const t = await setup({ sessions: [card({ id: 'a' }), card({ id: 'limited', ...limitHit(T0 + HOUR) }),
      card({ id: 'codex', provider: 'codex', ...limitHit(T0 + 2 * HOUR) })] });
    t.clock.create(toA({ kind: 'limitReset', repeat: true }), 'owner');
    t.advance(HOUR);
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(1);
    t.advance(HOUR);
    await t.clock.tick();
    expect(t.clock.views()[0]?.history).toHaveLength(1);
  });

  it('Run now goes at once, as a message sent by hand would, and keeps the next time', async () => {
    const t = await setup({ sessions: [card({ id: 'a' }), card({ id: 'cut', ...limitHit(T0 + 3 * HOUR) })] });
    const s = t.clock.create(toA({ kind: 'cron', cron: '0 9 * * *' }), 'owner');
    const run = await t.clock.runNow(s.id);
    expect(run).toMatchObject({ manual: true, outcome: 'queued' });
    expect(t.store.get(s.id)!.nextAt).toBe(s.nextAt);
  });
});

describe('the project\'s max running', () => {
  it('a due run waits in the queue for a free slot, like a message sent by hand', async () => {
    const sessions = [card({ id: 'a' }), card({ id: 'busy', state: 'working' })];
    const t = await setup({ sessions });
    t.runs.apply({ type: 'setMaxRunning', folder: 'app', max: 1 }, 'owner');
    t.clock.create(toA({ kind: 'once', at: T0 + MIN }), 'owner');
    t.advance(MIN);
    await t.clock.tick();
    const result = evaluate({ runs: t.runs.runs(), sessions, maxRunning: t.runs.maxRunning(), now: t.now() });
    expect(result.ready).toEqual([]);
    expect(result.views[0]).toMatchObject({ status: 'queued', reason: 'Queued: 1 of 1 running in app' });
    // The busy chat finishes: the slot frees and the run is ready.
    const freed = evaluate({ runs: t.runs.runs(), sessions: [card({ id: 'a' }), card({ id: 'busy', stateSince: 1 })], maxRunning: t.runs.maxRunning(), now: t.now() });
    expect(freed.ready).toHaveLength(1);
  });

  it('a project target is handed to the orchestrator through the queue', async () => {
    const t = await setup();
    t.clock.create({ target: { kind: 'project', cwd: '/work/app' }, prompt: 'Nightly tests', when: { kind: 'once', at: T0 + MIN } }, 'agent');
    t.advance(MIN);
    await t.clock.tick();
    expect(t.runs.runs()[0]).toMatchObject({ target: { kind: 'handoff', cwd: '/work/app', provider: null }, by: 'agent' });
  });
});

describe('failures', () => {
  it('three failed runs in a row pause a recurring schedule and tell the owner', async () => {
    const t = await setup();
    const s = t.clock.create(toA({ kind: 'cron', cron: '0 * * * *' }), 'owner');
    t.sessions.list = [];
    for (let i = 0; i < 3; i++) {
      t.set(t.store.get(s.id)!.nextAt!);
      await t.clock.tick();
    }
    const after = t.store.get(s.id)!;
    expect(after.history.map((r) => r.outcome)).toEqual(['failed', 'failed', 'failed']);
    expect(after).toMatchObject({ paused: true, failures: 3 });
    expect(after.pausedReason).toMatch(/Paused after 3 failed runs in a row\. Last: The chat is no longer on the canvas/);
    expect(t.notify).toHaveBeenCalledTimes(1);
    // Paused: the next hour runs nothing.
    t.advance(HOUR);
    await t.clock.tick();
    expect(t.store.get(s.id)!.history).toHaveLength(3);
    // Resumed, it counts afresh.
    t.clock.pause(s.id, false);
    expect(t.store.get(s.id)!).toMatchObject({ failures: 0, paused: false });
    expect(t.store.get(s.id)!.pausedReason).toBeUndefined();
  });

  it('a run the queue fails counts as a failure; a sent one resets the count', async () => {
    const t = await setup();
    const s = t.clock.create(toA({ kind: 'cron', cron: '0 * * * *' }), 'owner');
    t.set(s.nextAt!);
    await t.clock.tick();
    const r = t.runs.runs()[0]!;
    await t.runs.markFailed(r.id, 'Codex is signed out');
    expect(t.store.get(s.id)!).toMatchObject({ failures: 1 });
    expect(t.store.get(s.id)!.history[0]).toMatchObject({ outcome: 'failed', detail: 'Codex is signed out' });
    t.set(t.store.get(s.id)!.nextAt!);
    await t.clock.tick();
    const r2 = t.runs.runs().find((x) => x.state === 'waiting')!;
    await t.runs.markStarting(r2.id);
    await t.runs.markStarted(r2.id, 'a');
    expect(t.store.get(s.id)!.failures).toBe(0);
  });

  it('a run taken out of the queue reads cancelled', async () => {
    const t = await setup({ sessions: [card({ id: 'a', state: 'working' })] });
    const s = t.clock.create(toA({ kind: 'once', at: T0 + MIN }), 'owner');
    t.advance(MIN);
    await t.clock.tick();
    t.runs.apply({ type: 'cancelRun', id: t.runs.runs()[0]!.id }, 'owner');
    expect(t.store.get(s.id)!.history[0]!.outcome).toBe('cancelled');
  });
});

describe('routines', () => {
  it('are off until turned on, and nothing is scheduled by default', async () => {
    const t = await setup();
    expect(t.store.all()).toEqual([]);
    expect(t.clock.routines().map((r) => [r.id, r.scheduleId])).toEqual([['resume-limit', null], ['nightly-release', null], ['morning-summary', null], ['process-report', null]]);
    expect(t.clock.limitChoice('ask')).toBe('ask');
  });

  it('resume-limit: on, the limit-reset watch continues cut-off chats and the routine records it', async () => {
    const t = await setup({ sessions: [card({ id: 'a', ...limitHit(T0 - 1, T0 - HOUR) })] });
    const r = t.clock.setRoutine('resume-limit', true)!;
    expect(t.clock.limitChoice('ask')).toBe('continue');
    // As main wires it: LimitResets queues a Continue, the clock records it.
    t.clock.limitQueued(t.runs.queue({ target: { kind: 'session', id: 'a' }, after: [], prompt: 'Continue', by: 'owner' }));
    await Promise.resolve();
    expect(t.store.get(r.id)!.history[0]).toMatchObject({ outcome: 'queued', detail: 'Continuing “a”', sessionId: 'a' });
    t.clock.setRoutine('resume-limit', false);
    expect(t.clock.limitChoice('ask')).toBe('ask');
  });

  it('resume-limit: Run now continues the chats whose limit has reset', async () => {
    const t = await setup({ sessions: [card({ id: 'a', ...limitHit(T0 - 1, T0 - HOUR) }), card({ id: 'b', ...limitHit(T0 + HOUR) })] });
    const r = t.clock.setRoutine('resume-limit', true)!;
    const run = await t.clock.runNow(r.id);
    expect(run).toMatchObject({ outcome: 'queued', sessionId: 'a' });
    expect(t.runs.runs().map((x) => x.target)).toEqual([{ kind: 'session', id: 'a' }]);
    expect(t.runs.runs()[0]!.prompt).toMatch(/interrupted \(a usage limit\)/);
  });

  it('nightly-release: skipped with its reason when the checks refuse, handed to the orchestrator when they pass', async () => {
    let check: { skip: string } | { cwd: string; prompt: string } = { skip: 'Nothing unreleased on main since v0.2.27.' };
    const t = await setup({ deps: { release: async () => check } });
    const r = t.clock.setRoutine('nightly-release', true)!;
    t.set(r.nextAt!);
    await t.clock.tick();
    expect(t.store.get(r.id)!.history[0]).toMatchObject({ outcome: 'skipped', detail: 'Nothing unreleased on main since v0.2.27.' });
    expect(t.store.get(r.id)!.failures).toBe(0);
    check = { cwd: '/work/app', prompt: 'Release' };
    t.set(t.store.get(r.id)!.nextAt!);
    await t.clock.tick();
    expect(t.runs.runs()[0]).toMatchObject({ target: { kind: 'handoff', cwd: '/work/app' }, prompt: 'Release' });
  });

  it('nightly-release cannot be turned on where it cannot run', async () => {
    const t = await setup({ deps: { releaseUnavailable: () => 'This copy was not built from a checkout.' } });
    expect(() => t.clock.setRoutine('nightly-release', true)).toThrow(/not built from a checkout/);
    expect(t.clock.routines()[1]!.unavailable).toMatch(/checkout/);
  });

  it('publishes the process note through the canvas agent reporting operation without starting a turn', async () => {
    let layout: Layout = { version: 1, zones: [], assignments: {} };
    let reports!: ProcessReports;
    const publishProcessReport = vi.fn(() => reports.publish());
    const t = await setup({ deps: { publishProcessReport } });
    reports = await ProcessReports.open(null, { layout: () => layout,
      apply: op => { layout = applyLayoutOp(layout, op); }, usage: async () => demoUsageSummary('30d', t.now(), '/agent') }, t.now);
    open.push(reports);
    reports.failure({ origin: 'origin', project: 'Example', action: 'continue_chat', reason: 'self' });
    const routine = t.clock.setRoutine('process-report', true)!;
    expect(wallDate(routine.nextAt!, ZONE).hour).toBe(9);
    t.set(routine.nextAt!);
    await t.clock.tick();
    expect(publishProcessReport).toHaveBeenCalledTimes(1);
    expect(layout.notes?.[0]?.text).toContain('targeted its own chat');
    const tool = CANVAS_TOOLS.find(tool => tool.name === 'publish_process_report')!;
    const result = await tool.handler({ publishProcessReport: () => reports.publish() } as CanvasApi, {});
    expect(result.text).toContain('Already published');
    expect(layout.notes).toHaveLength(1);
    expect(t.startAgent).not.toHaveBeenCalled();
    expect(t.store.get(routine.id)!.history[0]?.outcome).toBe('sent');
  });

  it('morning-summary starts a canvas agent conversation', async () => {
    const t = await setup();
    const r = t.clock.setRoutine('morning-summary', true)!;
    expect(wallDate(r.nextAt!, ZONE).hour).toBe(8);
    t.set(r.nextAt!);
    await t.clock.tick();
    expect(t.startAgent).toHaveBeenCalledWith(expect.stringMatching(/^Morning summary/));
    expect(t.store.get(r.id)!.history[0]).toMatchObject({ outcome: 'sent', sessionId: 'agent-1' });
  });
});

describe('five chats cut off by one usage limit (the resume routine)', () => {
  const five = (resetsAt: number) => ['a', 'b', 'c', 'd', 'e'].map((id) => card({ id, name: `Chat ${id}`, ...limitHit(resetsAt) }));

  it('continues each in its own chat at the reset, and the cap of 2 starts two at a time', async () => {
    const t = await setup({ sessions: five(T0 + HOUR) });
    t.runs.apply({ type: 'setMaxRunning', folder: 'app', max: 2 }, 'owner');
    const r = t.clock.setRoutine('resume-limit', true)!;
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(0); // still held
    t.set(T0 + HOUR + 1);
    await t.clock.tick();
    await Promise.resolve();
    expect(t.runs.runs().map((x) => x.target)).toEqual(['a', 'b', 'c', 'd', 'e'].map((id) => ({ kind: 'session', id })));
    expect(t.runs.runs().every((x) => /interrupted \(a usage limit\)/.test(x.prompt) && !x.message)).toBe(true);
    expect(t.store.get(r.id)!.history).toHaveLength(1);
    expect(t.store.get(r.id)!.history[0]!.detail).toBe('Continuing 5 chats: “Chat a”, “Chat b”, “Chat c”…');
    const first = evaluate({ runs: t.runs.runs(), sessions: t.sessions.list, maxRunning: t.runs.maxRunning(), now: t.now() });
    expect(first.ready).toHaveLength(2);
    expect(first.views.filter((v) => v.status === 'queued').map((v) => v.reason)).toEqual(Array(3).fill('Queued: 2 of 2 running in app'));
    // The two are sent and work; the next tick queues nothing more, even before their cards catch up.
    for (const id of first.ready) { await t.runs.markStarting(id); await t.runs.markStarted(id, t.runs.run(id)!.target.kind === 'session' ? (t.runs.run(id)!.target as { id: string }).id : ''); }
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(5);
    const started = t.runs.runs().filter((x) => x.state === 'started').map((x) => (x.target as { id: string }).id);
    t.sessions.list = t.sessions.list.map((c) => (started.includes(c.id) ? card({ id: c.id, state: 'working', stateSince: t.now() }) : c));
    const second = evaluate({ runs: t.runs.runs(), sessions: t.sessions.list, maxRunning: t.runs.maxRunning(), now: t.now() });
    expect(second.ready).toEqual([]);
    // They finish: the next two start.
    t.advance(20_000);
    t.sessions.list = t.sessions.list.map((c) => (started.includes(c.id) ? card({ id: c.id, stateSince: t.now() }) : c));
    const third = evaluate({ runs: t.runs.runs(), sessions: t.sessions.list, maxRunning: t.runs.maxRunning(), now: t.now() });
    expect(third.ready).toHaveLength(2);
  });

  it('a reset while the app was closed: they continue on the next launch, once', async () => {
    const dir = await tempDir();
    const first = await setup({ dir, sessions: five(T0 + HOUR) });
    first.clock.setRoutine('resume-limit', true);
    await first.clock.stop();
    const second = await setup({ dir, sessions: five(T0 + HOUR), deps: { now: () => T0 + 5 * HOUR } });
    await second.clock.tick();
    expect(second.runs.runs()).toHaveLength(5);
    await second.clock.tick();
    expect(second.runs.runs()).toHaveLength(5);
  });

  it('chats cut off before the routine was on, whose limit had already reset, are left for the owner', async () => {
    const t = await setup({ sessions: five(T0 - MIN) });
    t.clock.setRoutine('resume-limit', true);
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(0);
  });

  it('off, nothing continues', async () => {
    const t = await setup({ sessions: five(T0 + HOUR) });
    t.set(T0 + 2 * HOUR);
    await t.clock.tick();
    expect(t.runs.runs()).toHaveLength(0);
  });
});

describe('parseScheduleOp', () => {
  it('keeps only known fields and refuses the rest', () => {
    expect(parseScheduleOp({ type: 'pause', id: 'sch-1', paused: true, extra: 1 })).toEqual({ type: 'pause', id: 'sch-1', paused: true });
    expect(() => parseScheduleOp({ type: 'create', draft: { target: { kind: 'routine' }, prompt: 'x', when: { kind: 'once', at: 1 } } })).toThrow();
    expect(() => parseScheduleOp({ type: 'create', draft: { target: { kind: 'project', cwd: 'relative' }, prompt: 'x', when: { kind: 'once', at: 1 } } })).toThrow();
    expect(() => parseScheduleOp({ type: 'routine', routine: 'rm-rf', on: true })).toThrow();
    expect(parseScheduleOp({ type: 'create', draft: { target: { kind: 'agent' }, prompt: 'x', when: { kind: 'cron', cron: '0 8 * * *' } } }))
      .toEqual({ type: 'create', draft: { target: { kind: 'agent' }, prompt: 'x', when: { kind: 'cron', cron: '0 8 * * *' } } });
  });
});
