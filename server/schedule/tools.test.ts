import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionView, Snapshot } from '../../shared/types.ts';
import { define, type CanvasApi } from '../agent/tools.ts';
import { RunStore } from '../runs/store.ts';
import { ScheduleClock } from './clock.ts';
import { ScheduleStore } from './store.ts';
import { projectScheduleTools, scheduleTools } from './tools.ts';

const T0 = Date.parse('2026-11-29T08:00:00Z');
beforeEach(() => { vi.spyOn(process.stderr, 'write').mockImplementation(() => true); });

function card(id: string, cwd = '/work/app'): SessionView {
  return {
    id, provider: 'claude', hostId: null, name: id, cwd, folder: 'app', state: 'idle', need: null, activity: null, rawStatus: 'idle',
    stateSince: 0, startedAt: 0, branch: 'main', model: null, lastPrompt: null, lastAnswer: null, subagents: [], owner: 'here', ownerNote: null, host: null,
  };
}

async function setup() {
  const sessions = [card('a'), card('b', '/work/other')];
  const runs = await RunStore.load(null, () => T0);
  const store = await ScheduleStore.load(null);
  const clock = new ScheduleClock({ store, runs, sessions: () => sessions, agentProvider: () => 'claude', startAgent: async () => 'x', now: () => T0, zone: () => 'Asia/Yerevan', timers: false });
  const api = {
    snapshot: () => ({ sessions } as unknown as Snapshot),
    folderKind: async (p: string) => (p.startsWith('/work') ? 'dir' : 'missing'),
    schedules: clock,
  } as unknown as CanvasApi;
  const tools = Object.fromEntries(scheduleTools(define).map((t) => [t.name, t]));
  return { clock, store, runs, api, tools, sessions };
}

describe('the canvas agent\'s schedule tools', () => {
  it('fires a classified scheduled worker through the ordinary run queue', async () => {
    const t = await setup();
    for (const to of ['session', 'new_task']) {
      await t.tools.schedule_message!.handler(t.api, { to, session: 'a', folder: '/work/app', kind: 'infra', prompt: 'Nightly checks', when: 'in 2 hours' });
      const schedule = t.store.all().at(-1)!;
      const fired = await t.clock.runNow(schedule.id);
      expect(t.runs.run(fired.runId!)?.target).toMatchObject({ kind: to === 'session' ? 'session' : 'new', chatKind: 'infra' });
    }
  });

  it('schedule_message reads a friendly time and answers with the next run in words', async () => {
    const t = await setup();
    const r = await t.tools.schedule_message!.handler(t.api, { kind: 'infra', prompt: 'Run the tests', when: 'every weekday at 09:00', to: 'session', session: 'a' });
    expect(r.isError).toBe(false);
    expect(t.store.all()[0]?.target).toMatchObject({ kind: 'session', chatKind: 'infra' });
    expect(r.text).toMatch(/^Scheduled sch-\w+ "Run the tests" → “a”: Every weekday at 09:00; next tomorrow at 09:00 · in 21h\./);
    expect(t.store.all()[0]).toMatchObject({ by: 'agent', target: { kind: 'session', id: 'a' }, when: { kind: 'cron', cron: '0 9 * * 1-5' } });
  });

  it('checks targets and times, in a sentence', async () => {
    const t = await setup();
    const bad = async (args: Record<string, unknown>) => (await t.tools.schedule_message!.handler(t.api, { prompt: 'x', when: 'in 2 hours', ...args })).text;
    expect(await bad({ to: 'session', session: 'zz' })).toMatch(/No session has the id zz/);
    expect(await bad({ to: 'project', folder: '/nope' })).toMatch(/not a folder/);
    expect(await bad({ to: 'project', folder: 'relative' })).toMatch(/absolute path/);
    expect(await bad({ to: 'canvas_agent', when: 'whenever' })).toMatch(/does not read as a time/);
  });

  it('new_task and canvas_agent targets', async () => {
    const t = await setup();
    await t.tools.schedule_message!.handler(t.api, { prompt: 'Nightly tests', when: 'every night at 02:00', to: 'new_task', folder: '/work/app', provider: 'codex', title: 'Nightly tests' });
    await t.tools.schedule_message!.handler(t.api, { prompt: 'Summary', when: 'tomorrow at 08:00', to: 'canvas_agent' });
    expect(t.store.all().map((s) => s.target.kind)).toEqual(['new', 'agent']);
    expect(t.store.all()[0]!.target).toMatchObject({ provider: 'codex', cwd: '/work/app', title: 'Nightly tests', mode: null });
  });

  it('list, update and cancel; routines are listed but never changed', async () => {
    const t = await setup();
    await t.tools.schedule_message!.handler(t.api, { prompt: 'Run the tests', when: 'in 2 hours', to: 'session', session: 'a' });
    const id = t.store.all()[0]!.id;
    const listed = JSON.parse((await t.tools.list_schedules!.handler(t.api, {})).text);
    expect(listed.schedules[0]).toMatchObject({ id, when: 'Once, today at 14:00', status: 'scheduled', next: 'today at 14:00 · in 2h' });
    expect((await t.tools.update_schedule!.handler(t.api, { id, paused: true })).text).toMatch(/paused/);
    expect((await t.tools.update_schedule!.handler(t.api, { id, when: 'every day at 07:00', paused: false })).text).toMatch(/Every day at 07:00; next tomorrow at 07:00/);
    expect((await t.tools.cancel_schedule!.handler(t.api, { id })).text).toMatch(/^Cancelled/);
    expect(t.store.all()).toEqual([]);
    const r = t.clock.setRoutine('morning-summary', true)!;
    expect((await t.tools.cancel_schedule!.handler(t.api, { id: r.id })).text).toMatch(/Settings → Routines/);
    expect((await t.tools.update_schedule!.handler(t.api, { id: r.id, paused: true })).text).toMatch(/Settings → Routines/);
    expect(t.store.get(r.id)!.paused).toBe(false);
  });

  it('making or changing a schedule asks the owner; listing does not', async () => {
    const t = await setup();
    expect(Object.values(t.tools).map((x) => [x.name, x.safe])).toEqual([
      ['schedule_message', false], ['list_schedules', true], ['update_schedule', false], ['cancel_schedule', false],
    ]);
  });
});

describe('the orchestrator\'s schedule tools', () => {
  it('reach only this project: its workers, itself, new chats in its checkouts', async () => {
    const t = await setup();
    const workers = async () => [card('a')];
    const tools = Object.fromEntries(projectScheduleTools(define, {
      folder: '/work/app', schedules: () => t.clock, workers,
      worker: async (id) => { const w = (await workers()).find((x) => x.id === id); if (!w) throw new Error('Choose a worker chat from project_chats in this project.'); return w; },
      inProject: async (cwd) => cwd.startsWith('/work/app'),
    }).map((x) => [x.name, x]));
    const api = {} as CanvasApi;
    expect((await tools.schedule_message!.handler(api, { prompt: 'x', when: 'in 1 hour', to: 'session', session: 'b' })).text).toMatch(/Choose a worker/);
    expect((await tools.schedule_message!.handler(api, { prompt: 'x', when: 'in 1 hour', to: 'new_task', folder: '/work/other' })).text).toMatch(/belonging to this project/);
    expect((await tools.schedule_message!.handler(api, { prompt: 'x', when: 'in 1 hour', to: 'canvas_agent' })).isError).toBe(true);
    await tools.schedule_message!.handler(api, { prompt: 'Tests', when: 'every night at 02:00', to: 'project' });
    await tools.schedule_message!.handler(api, { prompt: 'Look', when: 'in 1 hour', to: 'session', session: 'a' });
    expect(t.store.all().map((s) => [s.target, s.by])).toEqual([[{ kind: 'project', cwd: '/work/app' }, 'orchestrator'], [{ kind: 'session', id: 'a' }, 'orchestrator']]);
    // Another project's schedule is not this one's to see or cancel.
    const other = t.clock.create({ target: { kind: 'session', id: 'b' }, prompt: 'y', when: { kind: 'once', at: T0 + 3_600_000 } }, 'owner');
    expect(JSON.parse((await tools.list_schedules!.handler(api, {})).text).schedules).toHaveLength(2);
    expect((await tools.cancel_schedule!.handler(api, { id: other.id })).text).toMatch(/No schedule of this project/);
  });
});
