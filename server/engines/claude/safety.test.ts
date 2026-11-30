// Safety levels on Claude Code (shared/safety.ts): what each level passes to the Agent SDK, that
// a resumed session keeps its level and always names its permission mode, and what changing the
// level does to a process already running.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatItem, ChatState, ChatUpdate } from '../../../shared/chat.ts';
import type { NewSessionRequest } from '../../../shared/bridge.ts';
import type { SafetyLevel } from '../../../shared/safety.ts';
import { applyUpdate } from '../chatLog.ts';
import { claudeStrictDenyRules, claudeStrictSandbox } from '../../safety/providers.ts';
import { ClaudeEngine, type ClaudeEngineOptions } from './engine.ts';
import { FakeSdk, NEW_SESSION_ID, SESSION_ID as S } from './fakeSdk.ts';
import type { Options, SDKMessage } from './sdk.ts';

const HISTORY = path.resolve(import.meta.dirname, '../../../fixtures/claude/history-basic.jsonl');
const BASH_INPUT = { command: 'npm test', description: 'Run the tests' };
const SUGGESTIONS = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' }];

const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

const M = 'cccccccc-0000-4000-8000-00000000000m';
/** A transcript whose last prompt ran in `mode`. */
const transcript = (mode: string) => [
  { type: 'user', uuid: 'u1', cwd: '/work/demo', sessionId: M, timestamp: '2026-11-01T09:00:00.000Z', permissionMode: mode, message: { role: 'user', content: 'do the work' } },
].map((r) => JSON.stringify(r)).join('\n') + '\n';

async function setup(opts: Partial<ClaudeEngineOptions> & { extra?: Record<string, string> } = {}) {
  const { extra, ...rest } = opts;
  const sdk = new FakeSdk();
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'ac-claude-safety-'));
  homes.push(home);
  const dir = path.join(home, 'projects', '-work-demo');
  await fs.mkdir(dir, { recursive: true });
  await fs.copyFile(HISTORY, path.join(dir, `${S}.jsonl`));
  for (const [id, text] of Object.entries(extra ?? {})) await fs.writeFile(path.join(dir, `${id}.jsonl`), text);
  const engine = new ClaudeEngine({ sdk, now: () => 1795000500000, claudeHome: home, ...rest });
  let state: ChatState | null = null;
  const open = async (id = S): Promise<ChatState> => {
    state = await engine.open(id, (u: ChatUpdate) => { if (state) state = applyUpdate(state, u); });
    return state;
  };
  const current = (): ChatState => state!;
  const item = <K extends ChatItem['kind']>(kind: K) => current().items.find((i): i is Extract<ChatItem, { kind: K }> => i.kind === kind);
  const until = async (cond: () => unknown, what = 'condition'): Promise<void> => {
    for (let n = 0; n < 2000; n++) {
      if (cond()) return;
      await new Promise((r) => setImmediate(r));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  return { sdk, engine, open, current, item, until };
}

const request = (over: Partial<NewSessionRequest> = {}): NewSessionRequest =>
  ({ provider: 'claude', cwd: '/work/new', model: null, effort: null, mode: null, text: 'Hello', images: [], ...over });
const denyRules = (o: Options): string[] => (o.settings as { permissions?: { deny?: string[] } } | undefined)?.permissions?.deny ?? [];

describe('Claude safety levels: what a new session is started with', () => {
  it('Auto (nothing asked): permission mode auto, no sandbox, no deny rules: as before levels existed', async () => {
    const { sdk, engine, open } = await setup();
    const id = await engine.start(request());
    expect(sdk.last.options.permissionMode).toBe('auto');
    expect(sdk.last.options.sandbox).toBeUndefined();
    expect(sdk.last.options.settings).toBeUndefined();
    expect(sdk.last.options.allowDangerouslySkipPermissions).toBeUndefined();
    expect(await open(id)).toMatchObject({ safety: 'auto', mode: 'auto' });
  });

  it.each(['default', 'acceptEdits', 'plan'] as const)('Auto keeps the mode picked with it (%s)', async (mode) => {
    const { sdk, engine, open } = await setup();
    const id = await engine.start(request({ safety: 'auto', mode }));
    expect(sdk.last.options.permissionMode).toBe(mode);
    expect(sdk.last.options.sandbox).toBeUndefined();
    expect(await open(id)).toMatchObject({ safety: 'auto', mode });
  });

  it('Strict: permission mode default, Claude Code’s sandbox with no network and no way out, and Read deny rules', async () => {
    const { sdk, engine, open } = await setup();
    const id = await engine.start(request({ safety: 'strict' }));
    const o = sdk.last.options;
    expect(o.permissionMode).toBe('default');
    expect(o.sandbox).toEqual(claudeStrictSandbox());
    expect(o.sandbox).toMatchObject({ enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: false, network: { allowedDomains: [], strictAllowlist: true } });
    expect(denyRules(o)).toEqual(claudeStrictDenyRules());
    expect(o.allowDangerouslySkipPermissions).toBeUndefined();
    expect(await open(id)).toMatchObject({ safety: 'strict', mode: 'default' });
  });

  it('Strict keeps Plan, and turns every other mode into Ask', async () => {
    const plan = await setup();
    await plan.engine.start(request({ safety: 'strict', mode: 'plan' }));
    expect(plan.sdk.last.options).toMatchObject({ permissionMode: 'plan', sandbox: { enabled: true } });
    for (const mode of ['auto', 'acceptEdits', 'bypassPermissions']) {
      const { sdk, engine } = await setup();
      await engine.start(request({ safety: 'strict', mode }));
      expect(sdk.last.options.permissionMode).toBe('default');
      expect(sdk.last.options.allowDangerouslySkipPermissions).toBeUndefined();
    }
  });

  it('Strict adds its deny rules to inline settings a session already has, and keeps the rest', async () => {
    const extras = (): Partial<Options> => ({ settings: { permissions: { deny: ['Bash(rm:*)'], allow: ['Read(./docs/**)'] }, includeCoAuthoredBy: false } as Options['settings'] });
    const { sdk, engine } = await setup({ extras });
    await engine.start(request({ safety: 'strict' }));
    expect(denyRules(sdk.last.options)).toEqual(['Bash(rm:*)', ...claudeStrictDenyRules()]);
    expect(sdk.last.options.settings).toMatchObject({ includeCoAuthoredBy: false, permissions: { allow: ['Read(./docs/**)'] } });
  });

  it('Turbo: bypassPermissions with the flag that permits it, and no sandbox', async () => {
    const { sdk, engine, open } = await setup();
    const id = await engine.start(request({ safety: 'turbo' }));
    expect(sdk.last.options).toMatchObject({ permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true });
    expect(sdk.last.options.sandbox).toBeUndefined();
    expect(await open(id)).toMatchObject({ safety: 'turbo', mode: 'bypassPermissions' });
  });

  it('a session started in Bypass with no level named is shown as what it is: Turbo', async () => {
    const { engine, open } = await setup();
    const id = await engine.start(request({ mode: 'bypassPermissions' }));
    expect(await open(id)).toMatchObject({ safety: 'turbo', mode: 'bypassPermissions' });
  });

  it('the app’s own coordinators have no level: the canvas agent’s folder keeps the mode the app gives it', async () => {
    const AGENT = '/data/agent';
    const extras = (cwd: string): Partial<Options> | null => (cwd === AGENT ? { permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true } : null);
    const { sdk, engine, open } = await setup({ extras, agentFolder: (cwd) => cwd === AGENT });
    const id = await engine.start(request({ cwd: AGENT, safety: 'strict' }));
    expect(sdk.last.options.sandbox).toBeUndefined();
    expect((await open(id)).safety).toBeUndefined();
  });
});

describe('Claude safety levels: a resumed session keeps its level', () => {
  it('always names its permission mode on resume (a resume once passed none, and every Continue ran in Ask)', async () => {
    for (const mode of ['auto', 'acceptEdits', 'default', 'plan']) {
      const { sdk, engine, open } = await setup({ extra: { [M]: transcript(mode) }, safetyOf: () => null });
      expect(await open(M)).toMatchObject({ mode, safety: 'auto' });
      await engine.send(M, 'Continue where you left off.', []);
      expect(sdk.last.options).toMatchObject({ resume: M, permissionMode: mode });
      expect(sdk.last.options.sandbox).toBeUndefined();
    }
  });

  it('a session from before levels, with nothing saved, resumes in Auto with the mode it had', async () => {
    const { sdk, engine, open } = await setup();
    expect(await open()).toMatchObject({ mode: 'auto', safety: 'auto' });
    await engine.send(S, 'go on', []);
    expect(sdk.last.options).toMatchObject({ resume: S, permissionMode: 'auto' });
    expect(sdk.last.options.sandbox).toBeUndefined();
    expect(sdk.last.options.allowDangerouslySkipPermissions).toBeUndefined();
  });

  it('Strict: the saved level wins over a freer mode in the transcript, and the sandbox is back on the resumed process', async () => {
    const { sdk, engine, open } = await setup({ extra: { [M]: transcript('auto') }, safetyOf: (id) => (id === M ? 'strict' : null) });
    expect(await open(M)).toMatchObject({ safety: 'strict', mode: 'default' });
    await engine.send(M, 'go on', []);
    expect(sdk.last.options).toMatchObject({ resume: M, permissionMode: 'default', sandbox: { enabled: true, failIfUnavailable: true } });
    expect(denyRules(sdk.last.options)).toEqual(claudeStrictDenyRules());
  });

  it('Strict survives the process being closed and started again', async () => {
    const { sdk, engine, open, current, until } = await setup({ safetyOf: () => 'strict' });
    await open();
    await engine.send(S, 'Say hello', []);
    await sdk.last.replay('stream-text.json');
    await until(() => current().turn === 'idle', 'turn idle');
    sdk.last.crash();
    await until(() => current().owner === 'nobody', 'process gone');
    await engine.send(S, 'Again', []);
    expect(sdk.queries).toHaveLength(2);
    expect(sdk.last.options).toMatchObject({ resume: S, permissionMode: 'default', sandbox: { enabled: true } });
    expect(current().safety).toBe('strict');
  });

  it('Turbo: resumes in bypassPermissions with the flag that permits it', async () => {
    const { sdk, engine, open } = await setup({ safetyOf: () => 'turbo' });
    expect(await open()).toMatchObject({ safety: 'turbo', mode: 'bypassPermissions' });
    await engine.send(S, 'go on', []);
    expect(sdk.last.options).toMatchObject({ resume: S, permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true });
  });

  it('a transcript that last ran in Bypass does not make a session Turbo by itself', async () => {
    const { sdk, engine, open } = await setup({ extra: { [M]: transcript('bypassPermissions') }, safetyOf: () => null });
    expect(await open(M)).toMatchObject({ safety: 'auto', mode: 'auto' });
    await engine.send(M, 'go on', []);
    expect(sdk.last.options.permissionMode).toBe('auto');
    expect(sdk.last.options.allowDangerouslySkipPermissions).toBeUndefined();
  });

  it('a coordinator’s session (no level saved for it at all) has none when reopened', async () => {
    const { engine, open } = await setup({ safetyOf: () => undefined });
    expect((await open()).safety).toBeUndefined();
    await expect(engine.send(S, 'go on', [])).resolves.toBeUndefined();
  });
});

describe('Claude safety levels: changing the level of a session', () => {
  it('before any process runs: the next one starts with the level', async () => {
    const { sdk, engine, open, current } = await setup();
    await open();
    await engine.setSafety(S, 'strict');
    expect(current()).toMatchObject({ safety: 'strict', mode: 'default' });
    expect(sdk.queries).toHaveLength(0);
    await engine.send(S, 'go', []);
    expect(sdk.last.options).toMatchObject({ permissionMode: 'default', sandbox: { enabled: true } });
  });

  it('Strict on a running process: it asks from now on, and the sandbox starts with the next message', async () => {
    const { sdk, engine, open, current, until } = await setup();
    await open();
    await engine.send(S, 'Say hello', []);
    await sdk.last.replay('stream-text.json');
    await until(() => current().turn === 'idle', 'turn idle');
    expect(sdk.last.options.sandbox).toBeUndefined();
    await engine.setSafety(S, 'strict');
    expect(sdk.last.calls).toContainEqual(['setPermissionMode', 'default']);
    expect(current()).toMatchObject({ safety: 'strict', mode: 'default' });
    expect(current().items.at(-1)).toMatchObject({ kind: 'notice', text: 'Strict: every action now asks, and the sandbox starts with your next message.' });
    await engine.send(S, 'Next', []);
    expect(sdk.queries).toHaveLength(2);
    expect(sdk.queries[0]!.closed).toBe(true);
    expect(sdk.last.options).toMatchObject({ resume: S, permissionMode: 'default', sandbox: { enabled: true } });
  });

  it('Strict picked mid-turn: the unsandboxed process ends with the turn, so nothing later runs in it', async () => {
    const { sdk, engine, open, current, until } = await setup();
    await open();
    await engine.send(S, 'Say hello', []);
    await until(() => current().turn === 'running', 'turn running');
    await engine.setSafety(S, 'strict');
    expect(current().items.at(-1)).toMatchObject({ kind: 'notice', text: 'Strict: every action now asks. The sandbox starts with your next message, once this turn has finished.' });
    const first = sdk.last;
    await first.replay('stream-text.json');
    await until(() => current().turn === 'idle' && current().owner === 'nobody', 'process closed at the end of the turn');
    expect(first.closed).toBe(true);
    await engine.send(S, 'Next', []);
    expect(sdk.last).not.toBe(first);
    expect(sdk.last.options).toMatchObject({ permissionMode: 'default', sandbox: { enabled: true } });
  });

  it('Strict offers no "Always allow", even when Claude Code suggests a rule', async () => {
    const { sdk, engine, open, item, until } = await setup({ safetyOf: () => 'strict' });
    await open();
    await engine.send(S, 'Run', []);
    void sdk.last.ask('Bash', BASH_INPUT, { toolUseID: 'toolu_x', suggestions: SUGGESTIONS });
    await until(() => item('approval'), 'approval');
    expect(item('approval')).toMatchObject({ status: 'pending', alwaysLabel: null });
    await expect(engine.answerApproval(S, item('approval')!.id, 'allowAlways')).rejects.toThrow(/Always allow/);
  });

  it('Strict stays Strict when Claude Code leaves plan mode into a freer one', async () => {
    const { sdk, engine, open, current, until } = await setup({ safetyOf: () => 'strict' });
    await open();
    await engine.setMode(S, 'plan');
    expect(current()).toMatchObject({ safety: 'strict', mode: 'plan' });
    await engine.send(S, 'Plan it', []);
    await until(() => sdk.last.prompts.length === 1, 'prompt sent');
    sdk.last.emit({ type: 'system', subtype: 'status', status: null, permissionMode: 'acceptEdits', uuid: 'st-1', session_id: S } as unknown as SDKMessage);
    await until(() => current().mode === 'default', 'mode back to Ask');
    expect(sdk.last.calls).toContainEqual(['setPermissionMode', 'default']);
    expect(current().safety).toBe('strict');
  });

  it('Turbo: the mode becomes Bypass; back to Auto it asks again', async () => {
    const { sdk, engine, open, current } = await setup();
    await open();
    await engine.setSafety(S, 'turbo');
    expect(current()).toMatchObject({ safety: 'turbo', mode: 'bypassPermissions' });
    await engine.send(S, 'go', []);
    expect(sdk.last.options).toMatchObject({ permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true });
    await engine.setSafety(S, 'auto');
    expect(current()).toMatchObject({ safety: 'auto', mode: 'auto' });
    expect(sdk.last.calls).toContainEqual(['setPermissionMode', 'auto']);
  });

  it('the level follows a mode picked in the old picker: Bypass is Turbo, Auto leaves Strict, Ask stays in Auto', async () => {
    const { engine, open, current } = await setup();
    await open();
    await engine.setMode(S, 'bypassPermissions');
    expect(current()).toMatchObject({ safety: 'turbo', mode: 'bypassPermissions' });
    await engine.setMode(S, 'default');
    expect(current()).toMatchObject({ safety: 'auto', mode: 'default' });
    await engine.setSafety(S, 'strict');
    await engine.setMode(S, 'plan');
    expect(current()).toMatchObject({ safety: 'strict', mode: 'plan' });
    await engine.setMode(S, 'plan', 'permissions');
    expect(current()).toMatchObject({ safety: 'auto', mode: 'plan' });
    await engine.setSafety(S, 'strict');
    await engine.setMode(S, 'acceptEdits');
    expect(current()).toMatchObject({ safety: 'auto', mode: 'acceptEdits' });
  });

  it('leaving Strict on a sandboxed process: the next message starts one without the sandbox', async () => {
    const { sdk, engine, open, current, until } = await setup({ safetyOf: () => 'strict' });
    await open();
    await engine.send(S, 'Say hello', []);
    await sdk.last.replay('stream-text.json');
    await until(() => current().turn === 'idle', 'turn idle');
    expect(sdk.last.options.sandbox).toBeDefined();
    await engine.setSafety(S, 'auto');
    expect(current()).toMatchObject({ safety: 'auto', mode: 'auto' });
    await engine.send(S, 'Next', []);
    expect(sdk.queries).toHaveLength(2);
    expect(sdk.last.options.permissionMode).toBe('auto');
    expect(sdk.last.options.sandbox).toBeUndefined();
  });
});
