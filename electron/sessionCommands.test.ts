import { expect, it, vi } from 'vitest';
import { SessionsFile } from '../server/sessionsFile.ts';
import { SettingsFile } from '../server/settingsFile.ts';
import { SafetyDesk } from '../server/safety/desk.ts';
import type { ChatEngine } from '../server/engines/engine.ts';
import type { ChatState, ChatUpdate } from '../shared/chat.ts';
import type { NewSessionRequest } from '../shared/bridge.ts';
import { ChatHub } from './chats.ts';
import { sessionCommands } from './sessionCommands.ts';

const profiles = [
  { model: 'one', effort: 'low', label: 'One' },
  { model: 'two', effort: 'high', label: 'Two' },
];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function fixture() {
  const sessions = await SessionsFile.load(null);
  const settings = await SettingsFile.load(null);
  const emits = new Map<string, (u: ChatUpdate) => void>();
  const sent: string[] = [];
  const start = vi.fn(async () => 'new');
  const engine = {
    provider: 'codex', banner: null, start, busy: () => [], setMode: vi.fn(async () => {}),
    open: async (id: string, emit: (u: ChatUpdate) => void): Promise<ChatState> => {
      emits.set(id, emit);
      return { sessionId: id, provider: 'codex', owner: 'here', title: '', cwd: '/work', items: [], hasOlder: false,
        turn: 'idle', model: 'one', effort: 'low', models: [], mode: 'auto', modes: [], banner: null };
    },
    close: vi.fn((id: string) => { emits.delete(id); }),
    setModelProfile: async (id: string, model: string, effort: string) => {
      emits.get(id)!({ op: 'meta', patch: { model, effort } });
    },
    send: async (id: string) => {
      const state = chats.state(id)!;
      sent.push([id, state.model, state.effort].join(' '));
    },
  };
  const chats: ChatHub = new ChatHub({
    route: id => ({ engine: engine as unknown as ChatEngine, engineId: id }), stream: () => () => {},
  });
  const desk = new SafetyDesk({
    provider: () => 'codex', coordinator: () => false, own: async () => null,
    saved: id => sessions.settings(id), save: (id, patch) => sessions.setSettings(id, patch),
    apply: async () => ({ mode: 'auto' }),
  });
  const selected = deferred<typeof profiles[number]>();
  const resolving = deferred<void>();
  const commands = sessionCommands({
    sessions, settings, chats, desk, all: { codex: engine, claude: engine, acp: { ...engine, agentFor: () => undefined } },
    models: {
      liveProfiles: async () => profiles, pairsFor: () => null,
      resolved: async (_provider, model) => {
        if (model === 'two') { resolving.resolve(); return selected.promise; }
        return profiles[0]!;
      },
    },
    policyOn: true, folder: async () => 'dir', checkLogin: async () => 'binding',
    isCoordinator: () => false, logSaveError: vi.fn(), changed: vi.fn(), started: vi.fn(),
  });
  return { settings, sessions, chats, engine, commands, sent, selected, resolving };
}

it.each(['owner', 'control', 'worker'])('keeps an accepted pick through reload and %s send while other chats run', async via => {
  const { chats, engine, commands, sent, selected, resolving } = await fixture();
  await commands.open('A');
  await commands.open('B');
  const pick = commands.setModel('A', 'two|high');
  await resolving.promise;
  chats.close('A');
  chats.closeAll();
  expect(engine.close).toHaveBeenCalledExactlyOnceWith('B');
  const reopened = commands.open('A');
  const send = (id: string) => via === 'worker' ? commands.sendToChat(id, 'hi', [], true, async () => {})
    : via === 'control' ? commands.sendControl(id, 'hi', [], () => false)
    : commands.sendOwner(id, async () => ({ text: 'hi', images: [] }));
  const queued = send('A');
  await commands.open('B');
  await send('B');
  expect(sent).toEqual(['B one low']);
  selected.resolve(profiles[1]!);
  await Promise.all([pick, queued]);
  expect(await reopened).toMatchObject({ model: 'two', effort: 'high' });
  expect(sent).toEqual(['B one low', 'A two high']);
  chats.close('A');
  expect(chats.state('A')).toBeNull();
  expect(engine.close).toHaveBeenCalledWith('A');
});

it('releases a rejected change and permits the next accepted choice', async () => {
  const { chats, commands, selected, resolving, sessions } = await fixture();
  await commands.open('A');
  const failed = commands.setModel('A', 'two|high');
  await resolving.promise;
  const next = commands.setModel('A', 'one|low');
  chats.closeAll();
  selected.reject(new Error('offline'));
  await expect(failed).rejects.toThrow('offline');
  await next;
  expect(sessions.settings('A')).toMatchObject({ model: 'one', effort: 'low' });
  expect(chats.state('A')).toBeNull();
});

it('keeps owner login verification and the default agent cap at launch', async () => {
  const { commands, sessions, engine } = await fixture();
  const req: NewSessionRequest = { provider: 'codex', cwd: '/work', text: 'hello', images: [],
    mode: 'full-access', model: null, effort: null, safety: 'turbo' };
  expect(await commands.start(req)).toBe('codex:new');
  expect(sessions.settings('codex:new')).toMatchObject({ model: 'one', effort: 'low', safety: 'auto', mode: null });
  await commands.start(req, { by: 'owner', checkLogin: true });
  expect(engine.start).toHaveBeenLastCalledWith(expect.objectContaining({ safety: 'turbo', mode: 'full-access' }),
    expect.objectContaining({ ownerProfile: true }));
});

it('replays explicit Auto after the saved model, ignoring stale Full access and the new-chat preference', async () => {
  const { commands, settings, sessions, engine } = await fixture();
  await settings.update({ newChatSafety: 'turbo' });
  await sessions.setSettings('A', { model: 'two', effort: 'high', safety: 'auto', mode: 'full-access' });
  expect(await commands.open('A')).toMatchObject({ model: 'two', effort: 'high', mode: 'auto' });
  await commands.sendOwner('A', async () => ({ text: 'fixture', images: [] }));
  expect(engine.setMode.mock.calls).toEqual([['A', 'auto'], ['A', 'auto']]);
  await commands.open('B');
  expect(engine.setMode).toHaveBeenCalledTimes(2);
});
