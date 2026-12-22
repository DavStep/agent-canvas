// Changing a Codex chat's permissions while it runs. Codex takes approval policy and sandbox per
// turn (checked against codex-cli 0.154.0 with a real app server: a turn/start sent mid-turn
// changes the thread's settings, and the running turn goes on asking as before). So a pick made
// mid-turn goes out with the next turn, the chat and the menu say so, and for Full access Agent
// canvas allows what the running turn asks for meanwhile.
import { describe, expect, it } from 'vitest';
import type { ChatItem, ChatState, ChatUpdate } from '../../../shared/chat.ts';
import type { SafetyLevel } from '../../../shared/safety.ts';
import { SafetyDesk, SafetyRefused } from '../../safety/desk.ts';
import { applyUpdate } from '../chatLog.ts';
import { CodexEngine } from './engine.ts';
import { FakeAppServer, THREAD_ID as T } from './fakeAppServer.ts';

const WORKSPACE = { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
const TURN = 'turn-a1';
const completed = { method: 'turn/completed', params: { threadId: T, turn: { id: TURN, items: [], itemsView: 'notLoaded', status: 'completed', error: null, startedAt: 1795000200, completedAt: 1795000203, durationMs: 3000 } } };
const approval = (id: number, itemId: string, command: string) => ({
  method: 'item/commandExecution/requestApproval', id,
  params: { kind: 'command', threadId: T, turnId: TURN, itemId, startedAtMs: 1795000201001, environmentId: 'local', command, cwd: '/work/demo', reason: 'Needs to leave the sandbox', availableDecisions: ['accept', 'cancel'] },
});
const edits = (id: number, itemId: string) => ({ method: 'item/fileChange/requestApproval', id, params: { threadId: T, turnId: TURN, itemId, startedAtMs: 1795000201001, reason: 'Outside the folder', grantRoot: null } });
const settings = (approvalPolicy: string, sandboxPolicy: unknown) => ({ method: 'thread/settings/updated', params: { threadId: T, threadSettings: { approvalPolicy, sandboxPolicy } } });

function setup(level: SafetyLevel = 'auto') {
  const fake = new FakeAppServer();
  const engine = new CodexEngine({
    codexPath: '/fake/bin/codex', spawn: fake.spawn, now: () => 1795000300000, pollMs: 60_000, elsewhere: () => false,
    home: '/Users/owner', safetyOf: () => level,
  });
  let state: ChatState | null = null;
  const current = (): ChatState => state!;
  const until = async (cond: () => unknown, what = 'condition'): Promise<void> => {
    for (let n = 0; n < 400; n++) {
      if (cond()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  /** A chat on the Auto preset with a turn running. */
  const running = async (mode = 'auto'): Promise<void> => {
    state = await engine.open(T, (u: ChatUpdate) => { if (state) state = applyUpdate(state, u); });
    await engine.setMode(T, mode);
    await engine.send(T, 'Run the tests', []);
    expect(current().turn).toBe('running');
  };
  const notices = (): string[] => current().items.filter((i): i is Extract<ChatItem, { kind: 'notice' }> => i.kind === 'notice').map((i) => i.text);
  const prompts = () => current().items.filter((i): i is Extract<ChatItem, { kind: 'approval' }> => i.kind === 'approval');
  const finish = async (): Promise<void> => {
    fake.write(completed);
    await until(() => current().turn === 'idle', 'turn idle');
  };
  return { fake, engine, current, until, running, notices, prompts, finish };
}

describe('Codex: the owner raises a running chat to Full access', () => {
  it('keeps a downgrade requested while turn/start is in flight for the next turn', async () => {
    const { fake, engine, current, running, finish } = setup('turbo');
    try {
      const start = fake.handlers['turn/start']!;
      fake.handlers['turn/start'] = (p, f) => {
        fake.handlers['turn/start'] = start;
        void engine.setSafety(T, 'auto');
        return start(p, f);
      };
      await running('full-access');
      expect(current()).toMatchObject({ safety: 'auto', mode: 'auto', modeNext: { allowing: false } });
      await finish();
      await engine.send(T, 'next', []);
      expect(fake.requests('turn/start')[1]).toMatchObject({ approvalPolicy: 'on-request', sandboxPolicy: WORKSPACE });
    } finally { await engine.stop(); }
  });

  it('reproduces the report: started in Auto, switched to Full access mid-turn, the next command no longer waits for the owner', async () => {
    const { fake, engine, current, until, running, notices, prompts, finish } = setup();
    try {
      await running();
      expect(fake.requests('turn/start')[0]).toMatchObject({ approvalPolicy: 'on-request', sandboxPolicy: WORKSPACE });

      await engine.setSafety(T, 'turbo');
      // The menu shows the pick and that Codex itself takes it up with the next turn.
      expect(current()).toMatchObject({ mode: 'full-access', safety: 'turbo', modeNext: { allowing: true } });
      expect(notices().at(-1)).toMatch(/^Full access: Codex sets permissions per turn, so it takes this up with the next turn\. Until this turn ends, Agent canvas allows new routine actions\./);

      // What the running turn still asks for is allowed for the owner, with no prompt.
      fake.write(approval(7, 'exec-c9', "/bin/zsh -lc 'git tag v0.0.0 v0.2.43'"));
      await until(() => fake.replyTo(7), 'the reply to the command approval');
      expect(fake.replyTo(7)).toEqual({ id: 7, result: { decision: 'accept' } });
      fake.write(edits(8, 'patch-1'));
      await until(() => fake.replyTo(8), 'the reply to the edit approval');
      expect(fake.replyTo(8)).toEqual({ id: 8, result: { decision: 'accept' } });
      expect(prompts()).toEqual([]);

      // The turn ends: nothing waits any more, and the next turn is Codex's own Full access.
      await finish();
      expect(current().modeNext ?? null).toBeNull();
      await engine.send(T, 'And push', []);
      expect(fake.requests('turn/start')[1]).toMatchObject({ approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } });
      expect(current()).toMatchObject({ mode: 'full-access', safety: 'turbo' });
      expect(current().modeNext ?? null).toBeNull();
    } finally { await engine.stop(); }
  });

  it('the composer’s mode pick does the same as the level pick', async () => {
    const { fake, engine, current, until, running } = setup();
    try {
      await running();
      await engine.setMode(T, 'full-access', 'permissions');
      expect(current()).toMatchObject({ mode: 'full-access', safety: 'turbo', modeNext: { allowing: true } });
      fake.write(approval(3, 'exec-c9', 'npm publish'));
      await until(() => fake.replyTo(3), 'the reply');
      expect(fake.replyTo(3)).toEqual({ id: 3, result: { decision: 'accept' } });
    } finally { await engine.stop(); }
  });

  it('a prompt that is already waiting stays the owner’s to answer; what comes after it follows the pick', async () => {
    const { fake, engine, current, until, running, prompts } = setup();
    try {
      await running();
      fake.write(approval(1, 'exec-c9', 'rm -rf build'));
      await until(() => prompts().length === 1, 'the prompt');

      await engine.setSafety(T, 'turbo');
      expect(prompts()[0]).toMatchObject({ status: 'pending' });
      expect(fake.replyTo(1)).toBeUndefined();

      fake.write(approval(2, 'exec-c10', 'npm test'));
      await until(() => fake.replyTo(2), 'the reply to the later approval');
      expect(fake.replyTo(2)).toEqual({ id: 2, result: { decision: 'accept' } });
      // The first is still waiting, and the owner may still say no to it.
      expect(fake.replyTo(1)).toBeUndefined();
      await engine.answerApproval(T, prompts()[0]!.id, 'deny');
      await until(() => fake.replyTo(1), 'the owner’s answer');
      expect(fake.replyTo(1)).toEqual({ id: 1, result: { decision: 'cancel' } });
      expect(current().items.filter((i) => i.kind === 'approval')).toHaveLength(1);
    } finally { await engine.stop(); }
  });

  it('a request that offers no plain accept is still shown, and a question always is', async () => {
    const { fake, engine, until, running, prompts, current } = setup();
    try {
      await running();
      await engine.setSafety(T, 'turbo');
      const odd = approval(4, 'exec-c9', 'curl example.com');
      fake.write({ ...odd, params: { ...odd.params, availableDecisions: ['cancel'] } });
      await until(() => prompts().length === 1, 'the prompt');
      expect(fake.replyTo(4)).toBeUndefined();
      fake.write({ method: 'item/tool/requestUserInput', id: 5, params: { threadId: T, turnId: TURN, itemId: 'q1', questions: [{ id: 'a', header: 'Pick', question: 'Which?', options: [], isOther: true, isSecret: false }] } });
      await until(() => current().items.some((i) => i.kind === 'question'), 'the question');
      expect(fake.replyTo(5)).toBeUndefined();
    } finally { await engine.stop(); }
  });

  it('picked while idle it simply goes out with the next turn: nothing waits and nothing is said', async () => {
    const { fake, engine, current, notices, running, finish } = setup();
    try {
      await running();
      await finish();
      const said = notices().length;
      await engine.setSafety(T, 'turbo');
      expect(current().modeNext ?? null).toBeNull();
      expect(notices()).toHaveLength(said);
      await engine.send(T, 'Go', []);
      expect(fake.requests('turn/start')[1]).toMatchObject({ approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } });
    } finally { await engine.stop(); }
  });
});

describe('Codex: lowering a running chat', () => {
  it('Full access to Auto mid-turn: the turn cannot be tightened, so the menu and the chat say Auto starts with the next turn', async () => {
    const { fake, engine, current, until, running, notices, prompts, finish } = setup('turbo');
    try {
      await running('full-access');
      expect(fake.requests('turn/start')[0]).toMatchObject({ approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } });

      await engine.setMode(T, 'auto', 'permissions');
      expect(current()).toMatchObject({ mode: 'auto', safety: 'auto', modeNext: { allowing: false } });
      expect(notices().at(-1)).toBe('Auto starts with the next turn: Codex cannot change the permissions of a turn that is running. This turn finishes with Full access; press Stop to end it now.');

      // Nothing is allowed on the owner's behalf while a lower pick waits.
      fake.write(approval(1, 'exec-c9', 'npm test'));
      await until(() => prompts().length === 1, 'the prompt');
      expect(fake.replyTo(1)).toBeUndefined();

      await finish();
      expect(current().modeNext ?? null).toBeNull();
      await engine.send(T, 'Next', []);
      expect(fake.requests('turn/start')[1]).toMatchObject({ approvalPolicy: 'on-request', sandboxPolicy: WORKSPACE });
    } finally { await engine.stop(); }
  });

  it('Strict mid-turn starts with the next turn too, and says so instead of claiming it asks already', async () => {
    const { fake, engine, current, running, notices, finish } = setup();
    try {
      await running();
      await engine.setSafety(T, 'strict');
      expect(current()).toMatchObject({ safety: 'strict', modeNext: { allowing: false } });
      expect(notices().at(-1)).toBe('Strict starts with the next turn: Codex cannot change the permissions of a turn that is running. This turn finishes with Auto; press Stop to end it now.');
      expect(notices().some((n) => n.startsWith('Strict: Codex now asks'))).toBe(false);
      await finish();
      await engine.send(T, 'Next', []);
      expect(fake.requests('turn/start')[1]).toMatchObject({ approvalPolicy: 'untrusted' });
    } finally { await engine.stop(); }
  });

  it('picking back what the turn runs under leaves nothing waiting', async () => {
    const { fake, engine, current, until, running, prompts } = setup();
    try {
      await running();
      await engine.setSafety(T, 'turbo');
      expect(current().modeNext).toEqual({ allowing: true });
      await engine.setMode(T, 'auto', 'permissions');
      expect(current()).toMatchObject({ mode: 'auto', safety: 'auto' });
      expect(current().modeNext ?? null).toBeNull();
      // And the turn's own asks come to the owner again.
      fake.write(approval(1, 'exec-c9', 'npm test'));
      await until(() => prompts().length === 1, 'the prompt');
      expect(fake.replyTo(1)).toBeUndefined();
    } finally { await engine.stop(); }
  });

  it('a saved pick put back unchanged while a turn runs (a chat reopened) says nothing', async () => {
    const { engine, current, running, notices } = setup();
    try {
      await running();
      const said = notices().length;
      await engine.setMode(T, 'auto');
      expect(notices()).toHaveLength(said);
      expect(current().modeNext ?? null).toBeNull();
    } finally { await engine.stop(); }
  });
});

describe('Codex: the menu shows what the thread really runs under', () => {
  it('Codex keeps other settings than the preset the turn was started with: the menu follows them and the chat says why', async () => {
    const { fake, engine, current, until, running, notices, finish } = setup();
    try {
      await running();
      await finish();
      await engine.setSafety(T, 'turbo');
      await engine.send(T, 'Go', []);
      // As a managed requirement would: the turn started, the thread kept its sandbox.
      fake.write(settings('on-request', WORKSPACE));
      await until(() => current().mode === 'auto', 'the menu to follow');
      expect(current()).toMatchObject({ mode: 'auto', safety: 'auto' });
      expect(notices().at(-1)).toBe('Full access was not applied: Codex is running this chat with Auto. The Permissions menu shows what it runs under.');
    } finally { await engine.stop(); }
  });

  it('the settings Codex reports for the preset that was sent change nothing', async () => {
    const { fake, engine, current, running, notices, finish } = setup();
    try {
      await running();
      await finish();
      await engine.setSafety(T, 'turbo');
      await engine.send(T, 'Go', []);
      const said = notices().length;
      fake.write(settings('never', { type: 'dangerFullAccess' }));
      await new Promise((r) => setTimeout(r, 30));
      expect(current()).toMatchObject({ mode: 'full-access', safety: 'turbo' });
      expect(notices()).toHaveLength(said);
    } finally { await engine.stop(); }
  });
});

describe('Codex: no escalation, as before', () => {
  it('an agent cannot raise a running chat: the desk refuses, the engine is never told, and the turn’s asks still wait for the owner', async () => {
    const { fake, engine, current, until, running, prompts } = setup();
    try {
      await running();
      const saved: { safety?: SafetyLevel; mode: string | null } = { safety: 'auto', mode: 'auto' };
      const desk = new SafetyDesk({
        provider: () => 'codex', coordinator: () => false, saved: () => saved,
        save: async (_id, patch) => { Object.assign(saved, patch); },
        own: async () => null,
        apply: async (_id, level) => { await engine.setSafety(T, level); return { safety: current().safety, mode: current().mode }; },
      });
      await expect(desk.change('card', 'turbo', 'agent')).rejects.toBeInstanceOf(SafetyRefused);
      expect(current()).toMatchObject({ mode: 'auto', safety: 'auto' });
      expect(current().modeNext ?? null).toBeNull();
      fake.write(approval(1, 'exec-c9', 'npm test'));
      await until(() => prompts().length === 1, 'the prompt');
      expect(fake.replyTo(1)).toBeUndefined();

      // Lowering is the agent's to do; the owner's click is what raises.
      await desk.change('card', 'strict', 'agent');
      expect(current()).toMatchObject({ safety: 'strict', modeNext: { allowing: false } });
      await expect(desk.change('card', 'auto', 'agent')).rejects.toBeInstanceOf(SafetyRefused);
      await desk.change('card', 'turbo', 'owner');
      expect(current()).toMatchObject({ safety: 'turbo', mode: 'full-access', modeNext: { allowing: true } });
    } finally { await engine.stop(); }
  });
});
