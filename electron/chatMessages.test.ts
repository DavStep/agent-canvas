import { expect, it, vi } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ChatHub } from './chats.ts';
import { chatMessages } from './chatMessages.ts';
import { AttachmentStore, workerMessage } from '../server/agent/taskAttachments.ts';
import type { ChatEngine } from '../server/engines/engine.ts';
import type { ChatUpdate, SessionProvider } from '../shared/chat.ts';
import { withFiles } from '../shared/attachments.ts';
import type { MessageAction, QueuedRun } from '../shared/runs.ts';
import { RunStore } from '../server/runs/store.ts';
import { NotYet, RunScheduler } from '../server/runs/scheduler.ts';
import { session } from '../web/src/testSession.ts';

const id = 'one';
const message = (prompt: string) => ({ target: { kind: 'session' as const, id }, by: 'owner' as const, after: [], message: true, prompt });
function op(run: QueuedRun, action: MessageAction['action'], text?: string): MessageAction {
  return { id: run.id, session: id, action, version: run.messageVersion ?? 0, text };
}

async function fixture(provider: SessionProvider = 'codex') {
  const card = session({ id, state: 'working', provider, owner: 'here' });
  const store = await RunStore.load(null);
  let emit!: (u: ChatUpdate) => void;
  const engine: Partial<ChatEngine> = {
    provider, busy: () => [], close() {},
    async open(sessionId, push) {
      emit = push;
      return { sessionId, provider, owner: 'here', title: '', cwd: '/work', items: [], hasOlder: false,
        turn: 'running', model: null, models: [], mode: 'auto', modes: [], banner: null };
    },
  };
  const chats = new ChatHub({ route: () => ({ engine: engine as ChatEngine, engineId: 'native' }), stream: () => () => {} });
  await chats.open(id);
  const { guard } = chatMessages(chats, () => card, store, { keepImages: async () => [] });
  const submit = vi.fn();
  const scheduler = new RunScheduler({
    store, sessions: () => [card],
    launch: async (run, text, steer) => {
      const check = steer ?? guard(id, 'followUp');
      check(chats.state(id)!.turn === 'running' ? 'turn' : 'idle');
      submit(text, !!steer);
      return id;
    },
  });
  const steer = (r: QueuedRun) => scheduler.steer(op(r, 'steer'), guard(id, 'steer'));
  const turn = (turn: 'idle' | 'running') => emit({ op: 'meta', patch: { turn } });
  return { card, store, guard, submit, scheduler, steer, turn, emit };
}

it.each(['codex', 'claude'] as const)('claims a %s steer once before any await, rejecting stale clicks, edits and removals', async provider => {
  const { store, scheduler, steer, submit, card, turn } = await fixture(provider);
  const first = store.queue(message('first'));
  const second = store.queue(message('second'));
  const sending = steer(second);
  expect(() => steer(second)).toThrow();
  await expect(store.changeMessage(op(second, 'edit'))).rejects.toThrow();
  await expect(store.changeMessage(op(second, 'remove'))).rejects.toThrow();
  await sending;
  expect(store.messagesFor(id)).toEqual([first]);
  await store.changeMessage(op(first, 'remove'));
  card.state = 'idle';
  turn('idle');
  scheduler.tick();
  await scheduler.stop();
  expect(submit.mock.calls).toEqual([['second', true]]);
});

it('keeps a stale steer queued through a turn change and gives automatic dispatch the only claim', async () => {
  const { store, scheduler, submit, steer, card, turn } = await fixture();
  const first = store.queue(message('first'));
  const sending = steer(first);
  turn('idle');
  turn('running');
  await sending;
  expect(submit).not.toHaveBeenCalled();
  turn('idle');
  card.state = 'idle';
  const retry = store.run(first.id)!;
  expect(retry.state).toBe('waiting');
  scheduler.tick();
  expect(() => steer(retry)).toThrow();
  await expect(store.changeMessage(op(retry, 'edit'))).rejects.toThrow();
  await scheduler.stop();
  expect(submit.mock.calls).toEqual([['first', false]]);
});

it.each(['approval', 'question'] as const)('rechecks a late %s on both paths, even ahead of the card snapshot', async kind => {
  const { store, guard, emit, turn, scheduler, submit, steer } = await fixture();
  const first = store.queue(message('first'));
  const sending = steer(first);
  emit({ op: 'upsert', item: { kind, id: 'ask', at: 1, status: 'pending' } } as ChatUpdate);
  await sending;
  turn('idle');
  expect(() => guard(id, 'followUp')('idle')).toThrow(NotYet);
  expect(() => guard(id, 'send')('idle')).toThrow(NotYet);
  expect(store.messagesFor(id)).toHaveLength(1);
  expect(submit).not.toHaveBeenCalled();
  await scheduler.stop();
});

it('never steers ACP, an external writer, or an unavailable native route', async () => {
  const { guard, scheduler } = await fixture('acp');
  expect(() => guard(id, 'steer')('turn')).toThrow(NotYet);
  await scheduler.stop();
  const native = await fixture();
  expect(() => native.guard(id, 'steer')('elsewhere')).toThrow(NotYet);
  native.emit({ op: 'meta', patch: { steeringUnavailable: true } });
  expect(() => native.guard(id, 'steer')('turn')).toThrow(NotYet);
  native.card.provider = 'acp';
  expect(() => native.guard(id, 'steer')('turn')).toThrow(/provider changed/);
  await native.scheduler.stop();
});

it('persists full edits and attachments across relaunch, holds FIFO, and rejects an old revision', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'queued-chat-'));
  const file = path.join(dir, 'runs.json');
  const store = await RunStore.load(file);
  const { queue } = chatMessages({} as ChatHub, () => undefined, store, new AttachmentStore(dir));
  const images = [{ mime: 'image/png', dataUrl: 'data:image/png;base64,AQID' }];
  const files = [{ name: 'readme', path: '/project/readme' }];
  const original = 'long'.repeat(1200);
  await queue(id, { text: withFiles('codex', original, files), images });
  const [first] = store.messagesFor(id);
  const second = store.queue(message('second'));
  await store.changeMessage(op(first!, 'edit'));
  const held = store.run(first!.id)!;
  expect(await store.changeMessage(op(held, 'read'))).toBe(original);
  await store.changeMessage(op(held, 'draft', 'revised'));
  const resumed = await RunStore.load(file);
  const launch = vi.fn(async () => id);
  const scheduler = new RunScheduler({ store: resumed, sessions: () => [session({ id })], launch });
  scheduler.tick();
  expect(launch).not.toHaveBeenCalled();
  expect(await resumed.changeMessage(op(held, 'read'))).toBe('revised');
  expect(() => resumed.apply({ type: 'cancelRun', id: held.id }, 'agent')).toThrow();
  await expect(resumed.changeMessage(op(first!, 'remove'))).rejects.toThrow();
  await resumed.changeMessage(op(held, 'save', 'final'));
  await scheduler.stop();
  expect(launch).toHaveBeenCalledTimes(1);
  expect(launch).toHaveBeenCalledWith(expect.objectContaining({ id: held.id }), 'final', undefined);
  expect(resumed.messagesFor(id)).toEqual([second]);
  const delivered = resumed.run(held.id)!;
  expect(delivered.composer?.files).toEqual(files);
  expect((await workerMessage('codex', delivered.prompt, delivered.attachments!)).images).toEqual(images);
  expect((await RunStore.load(file)).messagesFor(id)).toEqual([second]);
});

it('keeps failed edits paused until explicit retry and refuses dependency or scheduled work', async () => {
  const { store, scheduler, submit, steer, card, turn } = await fixture();
  const link = store.queue({ ...message('other'), message: false, after: ['upstream'] });
  const first = store.queue(message('first'));
  const scheduled = store.queue({ ...message('scheduled'), scheduled: true });
  for (const r of [link, scheduled]) {
    expect(() => steer(r)).toThrow();
    await expect(store.changeMessage(op(r, 'edit'))).rejects.toThrow();
  }
  submit.mockImplementationOnce(() => { throw new Error('rejected'); });
  await steer(first);
  const failed = store.run(first.id)!;
  expect(failed.state).toBe('failed');
  await store.changeMessage(op(failed, 'edit'));
  await store.changeMessage(op(store.run(first.id)!, 'save', 'new text'));
  card.state = 'idle';
  turn('idle');
  scheduler.tick();
  expect(submit).toHaveBeenCalledTimes(1);
  await store.changeMessage(op(store.run(first.id)!, 'retry'));
  await scheduler.stop();
  expect(submit.mock.calls).toEqual([['first', true], ['new text', false]]);
});
