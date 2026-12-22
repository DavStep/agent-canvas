// Real ChatHub, scheduler, ACP transport and session/load. The child is a controlled
// codex-acp peer that won't accept steering outside its held session/prompt.
import { screenshotRef } from '../fixtures/screenshot.ts';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AcpEngine } from '../server/engines/acp/engine.ts';
import { AcpRecords } from '../server/engines/acp/records.ts';
import { RunStore } from '../server/runs/store.ts';
import { NotYet, RunScheduler } from '../server/runs/scheduler.ts';
import { withFiles } from '../shared/attachments.ts';
import type { QueuedRun } from '../shared/runs.ts';
import { ChatHub } from './chats.ts';
import { chatMessages } from './chatMessages.ts';

let dir: string;
let engine: AcpEngine;
let scheduler: RunScheduler;
const model = 'gpt-6.3-astra', effort = 'high';
beforeEach(async () => { dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'acp-steer-'))); });
afterEach(async () => {
  await engine?.stop();
  await scheduler?.stop();
  await fs.rm(dir, { recursive: true, force: true });
});

async function setup(version = 'supported', resume = false) {
  const log = path.join(dir, 'requests');
  const agent = { id: 'named', name: 'El Codex', command: 'codex-acp', args: [], env: { CODEX_HOME: dir }, icon: 'codex' as const };
  const records = await AcpRecords.load(null);
  engine = new AcpEngine({
    agents: () => [agent], records, resolve: async () => path.resolve(import.meta.dirname, '../fixtures/acp/fake-agent.mjs'),
    env: { PATH: process.env.PATH!, FAKE_ACP_CODEX: '1', FAKE_ACP_PARAMS_LOG: log, FAKE_ACP_STEERING: version },
    spawn: (file, args, options) => spawn(process.execPath, [file, ...args], options),
  });
  let local = 'persisted';
  if (resume) {
    await records.put({ id: local, agent: agent.id, agentName: agent.name, icon: agent.icon, sessionId: 'original-thread',
      cwd: dir, model, effort, mode: null, title: 'Image', lastPrompt: null, lastAnswer: null, startedAt: 1, updatedAt: 2 });
  } else local = await engine.start({ provider: 'acp', agent: agent.id, cwd: dir, text: 'hold turn', model, effort,
    images: [], mode: null }, { ownerProfile: true });
  const id = 'acp:' + local;
  const hub = new ChatHub({ route: () => ({ engine, engineId: local }), stream: () => () => {} });
  await hub.open(id);
  if (resume) {
    await engine.setModelProfile(local, model, effort);
    await engine.send(local, 'hold turn', []);
  }
  const state = () => hub.state(id)!;
  await vi.waitFor(() => expect(state().items.some(i => i.kind === 'assistant' && i.text.includes('Reading'))).toBe(true));
  const store = await RunStore.load(null);
  const { guard } = chatMessages(hub, () => engine.views()[0], store, { keepImages: async () => [] });
  scheduler = new RunScheduler({ store, sessions: () => engine.views(), launch: async (_run, text, steer) => {
    await hub.sendToChat(id, text, [], async () => {}, !steer, steer ?? guard(id, 'followUp'));
    return id;
  } });
  const enqueue = (prompt: string) => store.queue({ target: { kind: 'session', id }, after: [], message: true, by: 'owner', prompt });
  const promote = (r: QueuedRun) => scheduler.steer({ action: 'steer', session: id, id: r.id, version: r.messageVersion ?? 0 }, guard(id, 'steer'));
  const calls = async () => (await fs.readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const finish = async () => {
    await fs.writeFile(path.join(dir, 'finish'), '');
    await vi.waitFor(() => expect(state().turn).toBe('idle'));
  };
  return { local, id, agent, hub, state, store, enqueue, promote, calls, finish, guard, send: (text: string) =>
    engine.send(local, text, [], guard(id, 'steer')) };
}

it.each([false, true])('injects only once before the same prompt ends, resumed=%s', async resumed => {
  const { state, store, id, local, hub, enqueue, promote, calls, finish, guard } = await setup('supported', resumed);
  expect(state()).toMatchObject({ provider: 'acp', model, effort, turn: 'running', acpSteering: true });
  const opened = hub.turn(id);
  const image = resumed ? screenshotRef() : screenshotRef(1920, 911);
  await engine.send(local, withFiles('acp', 'look here', [{ path: '/files/buttons.png', name: 'buttons.png' }]), [image], guard(id, 'steer'));
  const queued = enqueue('I mean the small ones');
  scheduler.tick();
  const sending = promote(queued);
  expect(() => promote(queued)).toThrow();
  await sending;
  expect(store.messagesFor(id)).toHaveLength(0);
  expect(hub.turn(id)).toBe(opened);
  expect(state().turn).toBe('running');
  expect(state().items.filter(i => i.kind === 'user' && i.text === queued.prompt)).toHaveLength(1);
  const injected = (await calls()).filter(c => c.method === '_session/steering');
  expect(injected).toHaveLength(2);
  for (const c of injected) expect(c.params).toMatchObject({ working: true, sessionId: resumed ? 'original-thread' : 'fake-1',
    model, effort, home: dir, mode: state().mode, _meta: { steering: { idleBehavior: 'promptRequired' } } });
  expect(injected[0].params.prompt).toMatchObject([{ type: 'text', text: 'look here' }, { type: 'image', mimeType: 'image/png' },
    { type: 'resource_link', uri: 'file:///files/buttons.png' }]);
  expect(injected[0].params.prompt[1].data === image.dataUrl.split(',')[1]).toBe(true);
  expect(injected[1].params.prompt).toEqual([{ type: 'text', text: queued.prompt }]);
  await finish();
  expect(state().acpSteering).toBe(false);
  scheduler.tick();
  await scheduler.stop();
  expect((await calls()).filter(c => c.method === 'session/prompt')).toHaveLength(1);
});

it.each(['old', 'absent'])('requires a safe negotiated adapter (%s)', async version => {
  const { state, promote, enqueue, calls } = await setup(version);
  expect(state().acpSteering).toBeFalsy();
  expect(() => promote(enqueue('no'))).toThrow(NotYet);
  expect((await calls()).some(c => c.method === '_session/steering')).toBe(false);
});

it.each(['idle race', 'missing', 'failed', 'unknown', 'lost'])('handles ACP result %s without an adapter fallback', async result => {
  const { store, state, enqueue, promote, calls, finish } = await setup(result === 'missing' ? 'missing' : 'supported');
  const r = enqueue(result);
  await promote(r);
  const safe = result === 'idle race' || result === 'missing';
  expect(store.run(r.id)?.state).toBe(safe ? 'waiting' : 'failed');
  if (safe) expect(state().acpSteering).toBe(false);
  else {
    expect(store.run(r.id)?.error).toContain('before retrying');
    await finish();
    scheduler.tick();
    await scheduler.stop();
  }
  expect((await calls()).filter(c => c.method === 'session/prompt')).toHaveLength(1);
});

it('consumes a late injection acknowledgement even after turn completion', async () => {
  const { enqueue, promote, calls, finish, store, id } = await setup();
  const pending = promote(enqueue('late'));
  await vi.waitFor(async () => expect((await calls()).at(-1)?.method).toBe('_session/steering'));
  await finish();
  await pending;
  scheduler.tick();
  expect(store.messagesFor(id)).toHaveLength(0);
  expect((await calls()).filter(c => c.method === 'session/prompt')).toHaveLength(1);
});

it('rejects changed login scope without sending into the old connection', async () => {
  const { agent, send, calls } = await setup();
  agent.env = { CODEX_HOME: dir + '/new' };
  await expect(send('wrong login')).rejects.toThrow(/login changed/);
  expect((await calls()).some(c => c.method === '_session/steering')).toBe(false);
});
