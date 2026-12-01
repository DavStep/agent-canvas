// Stopping a chat's turn and messaging a busy chat (chatControl.ts), over a real run store and
// scheduler: stop is a manual stop that leaves the chat resumable, a busy chat's message is queued
// and delivered once when its turn ends (also after a relaunch), "now" steers where the engine can
// and falls back where it cannot, a chat waiting for its owner is never answered, and the app's
// note in the chat outlasts a relaunch (chatNotes.ts).
import { markBrief } from '../../shared/brief.ts';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatState, ImageRef } from '../../shared/chat.ts';
import type { QueuedRun } from '../../shared/runs.ts';
import type { SessionView } from '../../shared/types.ts';
import { ChatNotes } from '../chatNotes.ts';
import type { RunsApi } from '../runs/api.ts';
import { evaluate } from '../runs/evaluate.ts';
import { RunScheduler } from '../runs/scheduler.ts';
import { CLOSED_WHILE_STARTING, RunStore } from '../runs/store.ts';
import { ChatControl, queuedSummary, type ChatControlDeps, type ChatTurn } from './chatControl.ts';

const T0 = 1_000_000;
const tempDirs: string[] = [];
async function tempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ac-control-'));
  tempDirs.push(dir);
  return dir;
}
beforeEach(() => { vi.spyOn(process.stderr, 'write').mockImplementation(() => true); });
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

function card(patch: Partial<SessionView> & { id: string }): SessionView {
  return {
    provider: 'claude', hostId: null, name: `Chat ${patch.id}`, cwd: '/work/app', folder: 'app', state: 'idle', need: null,
    activity: null, rawStatus: 'idle', stateSince: T0 - 1000, startedAt: 0, branch: 'main', model: null,
    lastPrompt: null, lastAnswer: null, subagents: [], owner: 'here', ownerNote: null, host: null, ...patch,
  };
}

const runsOf = (store: RunStore, sessions: () => SessionView[], now: () => number): RunsApi => ({
  views: () => evaluate({ runs: store.runs(), sessions: sessions(), maxRunning: store.maxRunning(), now: now() }).views,
  maxRunning: () => store.maxRunning(),
  apply: (op, by) => store.apply(op, by),
  queue: (d) => store.queue(d),
  messages: (id) => store.messagesFor(id),
});

/** A chat engine in memory: which turns this app runs, what it was sent, what it was asked to stop. */
async function setup(cards: SessionView[], turn: Partial<ChatTurn> = {}) {
  let t = T0;
  const now = () => t;
  const store = await RunStore.load(null, now);
  const list = { cards };
  const sent: { id: string; text: string; images: ImageRef[] }[] = [];
  const interrupted: string[] = [];
  const notes = await ChatNotes.load(null, now);
  const deps: ChatControlDeps = {
    session: (id) => list.cards.find((c) => c.id === id),
    turn: async () => ({ runsHere: true, steers: true, ...turn }),
    interrupt: async (id) => {
      interrupted.push(id);
      // The engine stops the turn as the Stop button does: the card goes idle, not interrupted.
      list.cards = list.cards.map((c) => (c.id === id ? { ...c, state: 'idle', need: null, activity: null, stateSince: t } : c));
    },
    send: async (id, text, images) => { sent.push({ id, text, images }); },
    note: (id, text) => { notes.add(id, text); },
    attachments: async (paths) => paths.map((p) => ({ path: p, name: path.basename(p), mime: p.endsWith('.png') ? 'image/png' : null })),
    runs: runsOf(store, () => list.cards, now),
    settled: async (id) => list.cards.find((c) => c.id === id),
  };
  return { store, list, sent, interrupted, notes, deps, advance: (ms: number) => { t += ms; }, now, orchestrator: new ChatControl(deps, 'orchestrator') };
}

describe('stop', () => {
  it('stops a working turn as Stop does: idle (not interrupted), resumable, with a note and what was in flight', async () => {
    const { orchestrator, interrupted, notes, list } = await setup([card({ id: 'a', state: 'working', activity: 'Editing auth.ts', lastAnswer: 'Moving the session check\ninto middleware' })]);
    const { text, result } = await orchestrator.stop('a', 'Collides with Fix login: both edit auth.ts');
    expect(interrupted).toEqual(['a']);
    expect(result).toEqual({ stopped: true, state: 'idle', inFlight: { activity: 'Editing auth.ts', lastAnswer: 'Moving the session check' } });
    expect(list.cards[0]).toMatchObject({ state: 'idle', need: null });
    expect(text).toContain('can be continued');
    expect(text).toContain('uncommitted');
    expect(notes.of('a').map((n) => n.text)).toEqual(['Stopped by the project orchestrator: Collides with Fix login: both edit auth.ts']);
  });

  it('an idle chat is left alone: a no-op that says so', async () => {
    const { orchestrator, interrupted, notes } = await setup([card({ id: 'a' })]);
    const { text, result } = await orchestrator.stop('a');
    expect(result.stopped).toBe(false);
    expect(result.state).toBe('idle');
    expect(text).toContain('nothing was stopped');
    expect(interrupted).toEqual([]);
    expect(notes.of('a')).toEqual([]);
  });

  it('a turn another app runs cannot be stopped from here, and the error says why', async () => {
    const { orchestrator, interrupted } = await setup([card({ id: 'a', state: 'working', owner: 'elsewhere' })], { runsHere: false });
    await expect(orchestrator.stop('a')).rejects.toThrow(/running in another app.*ask the owner to stop it there/);
    expect(interrupted).toEqual([]);
  });

  it('an unknown chat is an error', async () => {
    const { orchestrator } = await setup([]);
    await expect(orchestrator.stop('nope')).rejects.toThrow('No chat has the id nope.');
  });
});

describe('message', () => {
  it('a free chat gets it now, with its attachments', async () => {
    const { orchestrator, sent, store } = await setup([card({ id: 'a' })]);
    const text = await orchestrator.message('a', { prompt: 'Add a test', attachments: ['/tmp/notes.md'] });
    expect(text).toBe('Sent to "Chat a" (a).');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain('Add a test');
    expect(sent[0]!.text).toContain('/tmp/notes.md');
    expect(store.runs()).toEqual([]);
  });

  it('a busy chat queues it for after its turn, in order, with its place in the queue', async () => {
    const { orchestrator, sent, store, deps } = await setup([card({ id: 'a', state: 'working' })]);
    expect(await orchestrator.message('a', { prompt: 'First note', attachments: ['/tmp/shot.png'] })).toMatch(/^Queued for "Chat a" \(position 1, run run-\w+\): it is sent by itself as soon as its current turn ends/);
    expect(await orchestrator.message('a', { prompt: 'Second note' })).toContain('position 2');
    expect(sent).toEqual([]);
    const queued = store.messagesFor('a');
    expect(queued.map((r) => r.prompt)).toEqual(['First note', 'Second note']);
    expect(queued[0]).toMatchObject({ message: true, after: [], by: 'orchestrator', attachments: [{ path: '/tmp/shot.png', name: 'shot.png', mime: 'image/png' }] });
    expect(queuedSummary(deps.runs, 'a')).toEqual({ queued: { count: 2, next: 'First note', runs: queued.map((r) => r.id) } });
    const views = deps.runs!.views();
    expect(views.map((v) => [v.position, v.status, v.reason])).toEqual([[1, 'queued', 'Queued for after its current turn'], [2, 'queued', 'Queued for after its current turn']]);
  });

  it('when "idle" refuses a busy chat', async () => {
    const { orchestrator, sent, store } = await setup([card({ id: 'a', state: 'working' })]);
    await expect(orchestrator.message('a', { prompt: 'x', when: 'idle' })).rejects.toThrow(/not free: it is working/);
    expect(sent).toEqual([]);
    expect(store.runs()).toEqual([]);
  });

  it('when "now" steers a turn this app runs on an engine that takes it', async () => {
    const { orchestrator, sent, store } = await setup([card({ id: 'a', state: 'working' })]);
    expect(await orchestrator.message('a', { prompt: 'Use the v2 API', when: 'now' })).toContain('Sent into "Chat a"\'s running turn');
    // An agent's message reaches the chat as its delegated brief (shared/brief.ts).
    expect(sent.map((s) => s.text)).toEqual([markBrief('Use the v2 API', { from: 'orchestrator' })]);
    expect(store.runs()).toEqual([]);
  });

  it('when "now" falls back to after the turn where it cannot steer, and says why', async () => {
    const acp = await setup([card({ id: 'a', state: 'working', provider: 'acp' })], { steers: false });
    expect(await acp.orchestrator.message('a', { prompt: 'x', when: 'now' })).toMatch(/^Not sent now: This agent cannot take a message into a running turn\. Queued for/);
    expect(acp.sent).toEqual([]);
    expect(acp.store.messagesFor('a')).toHaveLength(1);

    const elsewhere = await setup([card({ id: 'a', state: 'working', owner: 'elsewhere' })], { runsHere: false });
    expect(await elsewhere.orchestrator.message('a', { prompt: 'x', when: 'now' })).toMatch(/^Not sent now: its turn runs in another app\. Queued .* once the other app lets go of it/);
  });

  it('a chat waiting for its owner is never answered: the message queues behind the question', async () => {
    for (const need of ['permission', 'question'] as const) {
      const { orchestrator, sent, store } = await setup([card({ id: 'a', state: 'needs_you', need })]);
      for (const when of [undefined, 'now', 'after_turn'] as const) {
        const text = await orchestrator.message('a', { prompt: `Go on (${when})`, when });
        expect(text).toMatch(/waiting for its owner \((a permission request|a question)\)/);
        expect(text).toContain('Queued for');
      }
      expect(sent).toEqual([]);
      expect(store.messagesFor('a')).toHaveLength(3);
    }
  });

  it('a free chat with messages queued ahead takes the new one behind them', async () => {
    const { orchestrator, sent, store } = await setup([card({ id: 'a' })]);
    store.queue({ target: { kind: 'session', id: 'a' }, after: [], prompt: 'Earlier', by: 'agent', message: true });
    expect(await orchestrator.message('a', { prompt: 'Later' })).toContain('position 2');
    expect(sent).toEqual([]);
  });

  it('cancel takes one queued message back, or all of a chat\'s', async () => {
    const { orchestrator, store } = await setup([card({ id: 'a', state: 'working' })]);
    await orchestrator.message('a', { prompt: 'One' });
    await orchestrator.message('a', { prompt: 'Two' });
    await orchestrator.message('a', { prompt: 'Three' });
    const [first] = store.messagesFor('a');
    expect(orchestrator.cancel({ run: first!.id })).toBe(`Cancelled the queued message ${first!.id}.`);
    expect(store.messagesFor('a').map((r) => r.prompt)).toEqual(['Two', 'Three']);
    expect(orchestrator.cancel({ id: 'a' })).toBe('Cancelled 2 queued messages.');
    expect(store.runs()).toEqual([]);
    expect(() => orchestrator.cancel({ id: 'a' })).toThrow('Nothing is queued for a.');
    // A run that waits on other chats is not a message: unlink_sessions handles those.
    store.apply({ type: 'link', from: ['a'], to: 'b', prompt: 'After a' }, 'owner');
    const link = store.runs()[0]!;
    expect(() => orchestrator.cancel({ run: link.id })).toThrow(/not a queued message/);
  });
});

describe('delivery', () => {
  type Launch = (run: QueuedRun, text: string) => Promise<string>;

  it('a queued message goes out once, when the turn ends; the next waits for the turn that one starts', async () => {
    const s = await setup([card({ id: 'a', state: 'working' })]);
    await s.orchestrator.message('a', { prompt: 'One' });
    s.advance(10);
    await s.orchestrator.message('a', { prompt: 'Two' });
    const launch = vi.fn<Launch>(async (run) => {
      // The engine takes the send and the turn starts a moment later.
      return (run.target as { id: string }).id;
    });
    const scheduler = new RunScheduler({ store: s.store, sessions: () => s.list.cards, launch, now: s.now });
    const settle = async () => { scheduler.tick(); for (let i = 0; i < 10; i++) await Promise.resolve(); await s.store.flush(); };

    await settle();
    expect(launch).not.toHaveBeenCalled();
    // The turn ends.
    s.advance(5000);
    s.list.cards = [card({ id: 'a', state: 'needs_you', need: 'reply', stateSince: s.now() })];
    await settle();
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0]![1]).toBe('One');
    // Not sent twice, and "Two" waits: the chat has not started the turn "One" began.
    s.advance(1000);
    await settle();
    await settle();
    expect(launch).toHaveBeenCalledTimes(1);
    s.advance(1000);
    s.list.cards = [card({ id: 'a', state: 'working', stateSince: s.now() })];
    await settle();
    expect(launch).toHaveBeenCalledTimes(1);
    s.advance(20_000);
    s.list.cards = [card({ id: 'a', state: 'idle', stateSince: s.now() })];
    await settle();
    expect(launch).toHaveBeenCalledTimes(2);
    expect(launch.mock.calls[1]![1]).toBe('Two');
    await scheduler.stop();
  });

  it('a message is not held by the project\'s max running; new work is', async () => {
    const s = await setup([card({ id: 'a' }), card({ id: 'b', state: 'working' })]);
    s.store.apply({ type: 'setMaxRunning', folder: 'app', max: 1 }, 'owner');
    s.store.queue({ target: { kind: 'session', id: 'a' }, after: [], prompt: 'Message', by: 'orchestrator', message: true });
    const { ready } = evaluate({ runs: s.store.runs(), sessions: s.list.cards, maxRunning: s.store.maxRunning(), now: s.now() });
    expect(ready).toHaveLength(1);
  });

  it('a queued message survives a relaunch and is never sent twice', async () => {
    const file = path.join(await tempDir(), 'runs.json');
    const first = await RunStore.load(file, () => T0);
    const one = first.queue({ target: { kind: 'session', id: 'a' }, after: [], prompt: 'One', by: 'orchestrator', message: true });
    const two = first.queue({ target: { kind: 'session', id: 'b' }, after: [], prompt: 'Two', by: 'orchestrator', message: true });
    await first.markStarting(two.id); // the app closed while this one was being sent
    await first.flush();

    const store = await RunStore.load(file, () => T0 + 60_000);
    expect(store.run(one.id)).toMatchObject({ message: true, state: 'waiting' });
    expect(store.run(two.id)).toMatchObject({ state: 'failed', error: CLOSED_WHILE_STARTING });
    const launch = vi.fn<Launch>(async (run) => (run.target as { id: string }).id);
    const sessions = () => [card({ id: 'a', stateSince: T0 + 30_000 }), card({ id: 'b' })];
    const scheduler = new RunScheduler({ store, sessions, launch, now: () => T0 + 60_000 });
    scheduler.tick();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    await scheduler.stop();
    expect(launch.mock.calls.map((c) => c[1])).toEqual(['One']);

    const third = await RunStore.load(file, () => T0 + 120_000);
    const again = vi.fn<Launch>(async () => 'a');
    const s3 = new RunScheduler({ store: third, sessions, launch: again, now: () => T0 + 120_000 });
    s3.tick();
    await s3.stop();
    expect(again).not.toHaveBeenCalled();
  });
});

describe('chat notes', () => {
  it('a note is merged into the chat by time and outlasts a relaunch', async () => {
    const file = path.join(await tempDir(), 'chatNotes.json');
    const notes = await ChatNotes.load(file, () => 150);
    const { saved } = notes.add('a', 'Stopped by the canvas agent: collides with b');
    await saved;
    const state = { items: [{ kind: 'user', id: 'u1', at: 100, text: 'hi', images: [] }, { kind: 'assistant', id: 'x1', at: 200, text: 'ok', streaming: false }] } as unknown as ChatState;
    const again = await ChatNotes.load(file);
    const merged = again.merge('a', state);
    expect(merged.items.map((i) => i.kind)).toEqual(['user', 'notice', 'assistant']);
    expect(again.merge('a', merged).items).toHaveLength(3);
    expect(again.merge('b', state)).toBe(state);
  });
});
