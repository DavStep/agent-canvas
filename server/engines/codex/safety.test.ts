// Safety levels on Codex (shared/safety.ts): what each level sends to the app server when a
// thread starts, resumes and runs a turn, and that a reopened thread keeps its level.
import { describe, expect, it } from 'vitest';
import type { NewSessionRequest } from '../../../shared/bridge.ts';
import type { ChatState, ChatUpdate } from '../../../shared/chat.ts';
import type { SafetyLevel } from '../../../shared/safety.ts';
import { applyUpdate } from '../chatLog.ts';
import { CODEX_STRICT_PROFILE, CODEX_STRICT_READ_PROFILE, codexStrictProfile } from '../../safety/providers.ts';
import type { CodexCanvasAgent } from '../../agent/codex.ts';
import { CodexEngine } from './engine.ts';
import { FakeAppServer, THREAD_ID as T } from './fakeAppServer.ts';

const HOME = '/Users/owner';
const WORKSPACE = { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
const PROFILES = {
  [`permissions.${CODEX_STRICT_PROFILE}`]: codexStrictProfile(HOME, false),
  [`permissions.${CODEX_STRICT_READ_PROFILE}`]: codexStrictProfile(HOME, true),
};

function setup(opts: { configure?: (fake: FakeAppServer) => void; safetyOf?: (id: string) => SafetyLevel | null | undefined; agent?: CodexCanvasAgent } = {}) {
  const fake = new FakeAppServer();
  opts.configure?.(fake);
  const engine = new CodexEngine({
    agent: opts.agent, codexPath: '/fake/bin/codex', spawn: fake.spawn, now: () => 1795000300000, pollMs: 60_000, elsewhere: (id) => fake.lockedElsewhere.has(id),
    home: HOME, ...(opts.safetyOf ? { safetyOf: opts.safetyOf } : {}),
  });
  let state: ChatState | null = null;
  const open = async (id = T): Promise<ChatState> => {
    state = await engine.open(id, (u: ChatUpdate) => { if (state) state = applyUpdate(state, u); });
    return state;
  };
  const current = (): ChatState => state!;
  const until = async (cond: () => unknown, what = 'condition'): Promise<void> => {
    for (let n = 0; n < 400; n++) {
      if (cond()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  /** One message, its turn played to the end: the thread is loaded here afterwards. */
  const turn = async (text = 'Say hello'): Promise<void> => {
    await engine.send(T, text, []);
    await fake.replay('turn-text.jsonl');
    await until(() => current().turn === 'idle', 'turn idle');
  };
  return { fake, engine, open, current, until, turn };
}

const request = (over: Partial<NewSessionRequest> = {}): NewSessionRequest =>
  ({ provider: 'codex', cwd: '/work/demo', model: null, effort: null, mode: null, text: 'Hi', images: [], ...over });
const FULL_ACCESS_CONFIG = (f: FakeAppServer) => { f.config = { sandbox_mode: 'danger-full-access', approval_policy: 'never' }; };

describe('Codex safety levels: what a new thread is started with', () => {
  it.each(['auto', 'full-access', null])('never launches explicit Auto with unrestricted config (mode %s)', async mode => {
    const { fake, engine, open } = setup({ configure: FULL_ACCESS_CONFIG });
    try {
      await engine.start(request({ safety: 'auto', mode }));
      expect(fake.requests('thread/start')[0]).toMatchObject({ approvalPolicy: 'on-request', sandbox: 'workspace-write' });
      expect(fake.requests('turn/start')[0]).toMatchObject({ approvalPolicy: 'on-request', sandboxPolicy: WORKSPACE });
      expect(await open()).toMatchObject({ safety: 'auto', mode: 'auto' });
    } finally { await engine.stop(); }
  });

  it('Auto (nothing asked): no preset at all, so the owner’s Codex config applies as before levels existed', async () => {
    const { fake, engine, open } = setup();
    try {
      await engine.start(request());
      expect(fake.requests('thread/start')).toEqual([{ cwd: '/work/demo', model: 'demo-mini' }]);
      expect(fake.requests('turn/start')[0]).not.toHaveProperty('approvalPolicy');
      expect(fake.requests('turn/start')[0]).not.toHaveProperty('permissions');
      expect(await open()).toMatchObject({ safety: 'auto', mode: 'auto', ownMode: 'auto' });
    } finally { await engine.stop(); }
  });

  it('Auto over a full-access config is still that config, and says so: no preset sent, mode Full access, level Auto', async () => {
    const { fake, engine, open } = setup({ configure: FULL_ACCESS_CONFIG });
    try {
      await engine.start(request());
      expect(fake.requests('thread/start')).toEqual([{ cwd: '/work/demo', model: 'demo-mini' }]);
      expect(await open()).toMatchObject({ safety: 'auto', mode: 'full-access', ownMode: 'full-access' });
    } finally { await engine.stop(); }
  });

  it('Strict: approval policy untrusted, Codex’s sandbox through a permissions profile, never the old sandbox flag', async () => {
    const { fake, engine, open } = setup();
    try {
      await engine.start(request({ safety: 'strict' }));
      expect(fake.requests('thread/start')).toEqual([{ cwd: '/work/demo', model: 'demo-mini', approvalPolicy: 'untrusted', permissions: CODEX_STRICT_PROFILE, config: PROFILES }]);
      const profile = fake.requests('thread/start')[0].config[`permissions.${CODEX_STRICT_PROFILE}`];
      expect(profile).toMatchObject({ extends: ':workspace', network: { enabled: false }, filesystem: { [`${HOME}/.ssh`]: 'deny', [`${HOME}/**/.env`]: 'deny' } });
      expect(fake.requests('turn/start')[0]).toMatchObject({ approvalPolicy: 'untrusted', permissions: CODEX_STRICT_PROFILE });
      expect(fake.requests('turn/start')[0]).not.toHaveProperty('sandboxPolicy');
      expect(await open()).toMatchObject({ safety: 'strict', mode: 'auto' });
    } finally { await engine.stop(); }
  });

  it('Strict binds over a full-access config: the profile is sent whatever the config says', async () => {
    const { fake, engine, open } = setup({ configure: FULL_ACCESS_CONFIG });
    try {
      await engine.start(request({ safety: 'strict' }));
      expect(fake.requests('thread/start')[0]).toMatchObject({ approvalPolicy: 'untrusted', permissions: CODEX_STRICT_PROFILE });
      expect(fake.requests('thread/start')[0]).not.toHaveProperty('sandbox');
      expect(await open()).toMatchObject({ safety: 'strict', mode: 'auto' });
    } finally { await engine.stop(); }
  });

  it('Strict with Read only uses the read-only profile', async () => {
    const { fake, engine } = setup();
    try {
      await engine.start(request({ safety: 'strict', mode: 'read-only' }));
      expect(fake.requests('thread/start')[0]).toMatchObject({ approvalPolicy: 'untrusted', permissions: CODEX_STRICT_READ_PROFILE });
      expect(fake.requests('turn/start')[0]).toMatchObject({ approvalPolicy: 'untrusted', permissions: CODEX_STRICT_READ_PROFILE });
    } finally { await engine.stop(); }
  });

  it('Turbo: approval policy never and sandbox danger-full-access, always sent, also when the config already says so', async () => {
    for (const configure of [undefined, FULL_ACCESS_CONFIG]) {
      const { fake, engine, open } = setup({ configure });
      try {
        await engine.start(request({ safety: 'turbo' }));
        expect(fake.requests('thread/start')).toEqual([{ cwd: '/work/demo', model: 'demo-mini', approvalPolicy: 'never', sandbox: 'danger-full-access' }]);
        expect(await open()).toMatchObject({ safety: 'turbo', mode: 'full-access' });
      } finally { await engine.stop(); }
    }
  });

  it('Full access picked as a mode against the config is Turbo; picked when it is the config, it is Auto', async () => {
    const picked = setup();
    try {
      await picked.engine.start(request({ mode: 'full-access' }));
      expect(await picked.open()).toMatchObject({ safety: 'turbo', mode: 'full-access' });
    } finally { await picked.engine.stop(); }
    const own = setup({ configure: FULL_ACCESS_CONFIG });
    try {
      await own.engine.start(request({ mode: 'full-access' }));
      expect(await own.open()).toMatchObject({ safety: 'auto', mode: 'full-access' });
    } finally { await own.engine.stop(); }
  });

  it('binds a replacement before turn/start, reconciles only its client message id, and refuses weaker permissions', async () => {
    const { fake, engine } = setup();
    let allocations = 0;
    const takeover = { submission: 'transfer-1', allocating: async () => {}, allocated: async () => {}, rejected: async () => {}, beforeSend: async (id: string) => {
      expect(id).toBe(T);
      expect(fake.requests('turn/start')).toHaveLength(0);
      allocations++;
    } };
    try {
      await engine.start(request({ safety: 'strict' }), { takeover });
      expect(allocations).toBe(1);
      expect(fake.requests('turn/start')[0]).toMatchObject({ clientUserMessageId: 'transfer-1', permissions: CODEX_STRICT_PROFILE });
      expect(await engine.acceptedSubmission(T, 'transfer-1')).toBe(false);
      fake.thread.turns = [{ items: [{ type: 'userMessage', clientId: 'transfer-1' }] }];
      expect(await engine.acceptedSubmission(T, 'transfer-1')).toBe(true);
      const start = fake.handlers['thread/start']!;
      fake.handlers['thread/start'] = (p, f) => ({ ...start(p, f) as object, sandbox: { type: 'dangerFullAccess' } });
      await expect(engine.start(request({ safety: 'strict' }), { takeover })).rejects.toThrow(/permission mode/);
      expect(fake.requests('turn/start')).toHaveLength(1);
    } finally { await engine.stop(); }
  });

  it('the canvas agent’s own thread has no level', async () => {
    const cwd = '/data/agent';
    const agent = { cwd, auth: { command: '/key-helper', args: [] }, api: {} as CodexCanvasAgent['api'] };
    const { fake, engine, open } = setup({ agent });
    try {
      await engine.start(request({ cwd, safety: 'strict' }));
      expect(fake.requests('thread/start')[0]).not.toHaveProperty('permissions');
      expect((await open()).safety).toBeUndefined();
    } finally { await engine.stop(); }
  });
});

describe('Codex safety levels: a reopened thread keeps its level', () => {
  it.each(['strict', 'turbo', 'auto'] as const)('binds Auto from %s on resume over a full-access default', async before => {
    const { fake, engine, open, current } = setup({ safetyOf: () => before, configure: f => {
      FULL_ACCESS_CONFIG(f);
      f.resumeSandbox = { type: 'dangerFullAccess' };
    } });
    try {
      await open();
      if (before === 'auto') await engine.setMode(T, 'full-access');
      await engine.setSafety(T, 'auto');
      expect(current()).toMatchObject({ safety: 'auto', mode: 'auto' });
      await engine.send(T, 'hi', []);
      expect(fake.requests('thread/resume')[0]).toMatchObject({ approvalPolicy: 'on-request', sandbox: 'workspace-write' });
      expect(fake.requests('turn/start')[0]).toMatchObject({ approvalPolicy: 'on-request', sandboxPolicy: WORKSPACE });
      expect(current()).toMatchObject({ safety: 'auto', mode: 'auto' });
    } finally { await engine.stop(); }
  });

  it('nothing saved: Auto, and the resume and the turn send exactly what they did before levels', async () => {
    const { fake, engine, open, current } = setup();
    try {
      expect(await open()).toMatchObject({ safety: 'auto', mode: 'auto' });
      await engine.send(T, 'hi', []);
      expect(fake.requests('thread/resume')).toEqual([{ threadId: T, excludeTurns: true }]);
      expect(fake.requests('turn/start')[0]).not.toHaveProperty('approvalPolicy');
      expect(fake.requests('turn/start')[0]).not.toHaveProperty('sandboxPolicy');
      expect(fake.requests('turn/start')[0]).not.toHaveProperty('permissions');
      expect(current().safety).toBe('auto');
    } finally { await engine.stop(); }
  });

  it('Strict: the resume defines the profiles again, and every turn names one', async () => {
    const { fake, engine, open, current, turn } = setup({ safetyOf: (id) => (id === T ? 'strict' : null), configure: (f) => { f.resumeSandbox = { type: 'dangerFullAccess' }; } });
    try {
      expect(await open()).toMatchObject({ safety: 'strict', mode: 'auto' });
      await turn();
      expect(fake.requests('thread/resume')).toEqual([{ threadId: T, excludeTurns: true, approvalPolicy: 'untrusted', permissions: CODEX_STRICT_PROFILE, config: PROFILES }]);
      // The thread's own sandbox (full access here) does not become the chat's mode.
      expect(current()).toMatchObject({ safety: 'strict', mode: 'auto' });
      await turn('again');
      const turns = fake.requests('turn/start');
      expect(turns).toHaveLength(2);
      for (const t of turns) {
        expect(t).toMatchObject({ approvalPolicy: 'untrusted', permissions: CODEX_STRICT_PROFILE });
        expect(t).not.toHaveProperty('sandboxPolicy');
      }
    } finally { await engine.stop(); }
  });

  it('Turbo: the first turn sends Full access over whatever the thread had', async () => {
    const { fake, engine, open, current } = setup({ safetyOf: () => 'turbo' });
    try {
      expect(await open()).toMatchObject({ safety: 'turbo', mode: 'full-access' });
      await engine.send(T, 'hi', []);
      expect(fake.requests('turn/start')[0]).toMatchObject({ approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } });
      expect(current()).toMatchObject({ safety: 'turbo', mode: 'full-access' });
    } finally { await engine.stop(); }
  });

  it('a thread whose own sandbox is full access is not Turbo by itself: it runs as it did, at Auto', async () => {
    const { fake, engine, open, current } = setup({ configure: (f) => { f.resumeSandbox = { type: 'dangerFullAccess' }; } });
    try {
      await open();
      await engine.send(T, 'hi', []);
      expect(fake.requests('turn/start')[0]).not.toHaveProperty('approvalPolicy');
      expect(current()).toMatchObject({ mode: 'full-access', safety: 'auto' });
    } finally { await engine.stop(); }
  });
});

describe('Codex safety levels: changing the level of a thread', () => {
  it('Strict on a thread already loaded: turns ask and are confined at once, and the chat says what waits for the next open', async () => {
    const { fake, engine, open, current, turn } = setup();
    try {
      await open();
      await turn();
      await engine.setMode(T, 'auto');
      await engine.setSafety(T, 'strict');
      expect(current()).toMatchObject({ safety: 'strict', mode: 'auto' });
      expect(current().items.at(-1)).toMatchObject({ kind: 'notice', text: expect.stringMatching(/^Strict: Codex now asks before each command.*Reads of keys and \.env files are blocked from the next time this chat is opened\.$/) });
      await engine.send(T, 'next', []);
      const sent = fake.requests('turn/start').at(-1);
      expect(sent).toMatchObject({ approvalPolicy: 'untrusted', sandboxPolicy: WORKSPACE });
      // The profiles are not defined on this loaded thread, so none is named (Codex would refuse it).
      expect(sent).not.toHaveProperty('permissions');
    } finally { await engine.stop(); }
  });

  it('Strict picked before the first message: the resume defines the profiles and the turn names one', async () => {
    const { fake, engine, open } = setup();
    try {
      await open();
      await engine.setSafety(T, 'strict');
      await engine.send(T, 'hi', []);
      expect(fake.requests('thread/resume')[0]).toMatchObject({ approvalPolicy: 'untrusted', permissions: CODEX_STRICT_PROFILE, config: PROFILES });
      expect(fake.requests('turn/start')[0]).toMatchObject({ approvalPolicy: 'untrusted', permissions: CODEX_STRICT_PROFILE });
    } finally { await engine.stop(); }
  });

  it('Turbo, then back to Auto: Full access goes out, then asking again', async () => {
    const { fake, engine, open, current, turn } = setup();
    try {
      await open();
      await engine.setSafety(T, 'turbo');
      expect(current()).toMatchObject({ safety: 'turbo', mode: 'full-access' });
      await turn();
      expect(fake.requests('turn/start')[0]).toMatchObject({ approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } });
      await engine.setSafety(T, 'auto');
      expect(current()).toMatchObject({ safety: 'auto', mode: 'auto' });
      await engine.send(T, 'next', []);
      expect(fake.requests('turn/start').at(-1)).toMatchObject({ approvalPolicy: 'on-request', sandboxPolicy: WORKSPACE });
    } finally { await engine.stop(); }
  });

  it('the level follows a preset picked in the old picker: Full access is Turbo, Auto and Read only are Auto, Strict keeps Read only', async () => {
    const { engine, open, current } = setup();
    try {
      await open();
      await engine.setMode(T, 'full-access');
      expect(current()).toMatchObject({ safety: 'turbo', mode: 'full-access' });
      await engine.setMode(T, 'read-only');
      expect(current()).toMatchObject({ safety: 'auto', mode: 'read-only' });
      await engine.setSafety(T, 'strict');
      expect(current()).toMatchObject({ safety: 'strict', mode: 'read-only' });
      await engine.setMode(T, 'auto');
      expect(current()).toMatchObject({ safety: 'strict', mode: 'auto' });
      await engine.setMode(T, 'auto', 'permissions');
      expect(current()).toMatchObject({ safety: 'auto', mode: 'auto' });
      await engine.setMode(T, 'full-access');
      expect(current()).toMatchObject({ safety: 'turbo', mode: 'full-access' });
    } finally { await engine.stop(); }
  });
});
