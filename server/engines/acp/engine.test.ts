// The ACP engine against a real process speaking ACP over stdio: fixtures/acp/fake-agent.mjs.
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AcpAgentConfig } from '../../../shared/acp.ts';
import type { ChatItem, ChatState, ChatUpdate } from '../../../shared/chat.ts';
import { applyUpdate } from '../chatLog.ts';
import { AcpEngine, acpRulesMeta, type AcpTurnUsage, type AcpUsage } from './engine.ts';
import { rulesBlock } from '../../../shared/communicationRules.ts';
import { AcpRecords } from './records.ts';

const STUB = fileURLToPath(new URL('../../../fixtures/acp/fake-agent.mjs', import.meta.url));
const agent = (env: Record<string, string> = {}): AcpAgentConfig =>
  ({ id: 'fake', name: 'Fake Agent', command: process.execPath, args: [STUB], env, icon: 'agent' });

let dir: string;
let engine: AcpEngine;
let usage: AcpUsage[];
let turns: AcpTurnUsage[];
let changes: number;

async function make(env: Record<string, string> = {}, records?: AcpRecords, idleMs = 60_000, unpromptedQuietMs?: number): Promise<AcpEngine> {
  usage = [];
  turns = [];
  changes = 0;
  engine = new AcpEngine({
    agents: () => [agent(env)], resolve: async (a) => a.command, env: { PATH: process.env.PATH ?? '' },
    records: records ?? await AcpRecords.load(null), onUsage: (u) => usage.push(u), onTurnUsage: (u) => turns.push(u), onChange: () => { changes++; },
    shell: '/bin/sh', idleMs, ...(unpromptedQuietMs ? { unpromptedQuietMs } : {}),
  });
  return engine;
}

/** Follows one chat as the page does: the state kept current from the updates. */
async function watch(e: AcpEngine, id: string): Promise<{ state: () => ChatState }> {
  let state: ChatState | null = null;
  const queued: ChatUpdate[] = [];
  const s = await e.open(id, (u) => { if (state) state = applyUpdate(state, u); else queued.push(u); });
  state = queued.reduce(applyUpdate, s);
  return { state: () => state! };
}

const until = async (cond: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};
const kinds = (items: ChatItem[]) => items.map((i) => i.kind);

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'acp-engine-')));
  await fs.writeFile(path.join(dir, 'README.md'), '# Fake readme\n');
});
afterEach(async () => {
  await engine?.stop();
  await fs.rm(dir, { recursive: true, force: true });
});

const start = (e: AcpEngine, text: string) =>
  e.start({ provider: 'acp', agent: 'fake', cwd: dir, model: null, effort: null, mode: null, text, images: [] });

describe('AcpEngine with a stdio ACP agent', () => {
  it('keeps the automatic selection in the picker, reports the root model and persists switches', async () => {
    const file = path.join(dir, 'records.json');
    const e = await make({ FAKE_ACP_DEFAULT: '1' }, await AcpRecords.load(file));
    const id = await start(e, 'write start.txt');
    await until(() => !e.busy().length);
    const chat = await watch(e, id);
    expect(chat.state().models).toContainEqual({ id: 'default', label: 'Default (recommended)', isDefault: true });
    expect(e.views()[0]?.model).toBeNull();
    await e.send(id, 'report root model', []);
    await until(() => !e.busy().length);
    expect(chat.state().model).toBe('default');
    expect(e.views()[0]?.model).toBe('claude-opus-5-5');
    await e.stop();
    const resumed = await make({ FAKE_ACP_DEFAULT: '1' }, await AcpRecords.load(file));
    expect(resumed.views()[0]?.model).toBe('claude-opus-5-5');
    await watch(resumed, id);
    expect(resumed.views()[0]?.model).toBe('claude-opus-5-5');
    await resumed.setModel(id, 'fake-smart');
    expect(resumed.views()[0]?.model).toBe('fake-smart');
  });

  it('gives Claude Code\'s adapter model and thinking pairs and leaves its Bypass mode to Full access', async () => {
    const bin = path.join(dir, 'bin');
    await fs.mkdir(bin);
    const command = path.join(bin, 'claude-agent-acp');
    await fs.symlink(process.execPath, command);
    const log = path.join(dir, 'params.jsonl');
    engine = new AcpEngine({
      agents: () => [{ id: 'work', name: 'Claude work', command, args: [STUB], env: { FAKE_ACP_CLAUDE: '1', FAKE_ACP_PARAMS_LOG: log }, icon: 'claude', showInNewSession: true }],
      resolve: async (a) => a.command, env: { PATH: process.env.PATH ?? '' }, records: await AcpRecords.load(null),
    });
    const id = await engine.start({ provider: 'acp', agent: 'work', cwd: dir, model: 'claude-opus-5-5', effort: 'high', mode: null, text: 'write start.txt', images: [] });
    await until(() => !engine.busy().length);
    const chat = await watch(engine, id);
    expect(chat.state().modes.map(m => m.id)).toEqual(['ask', 'auto']);
    expect(chat.state()).toMatchObject({ model: 'claude-opus-5-5', effort: 'high' });
    const sent = (await fs.readFile(log, 'utf8')).trim().split('\n').map(l => JSON.parse(l)).filter(l => l.method === 'session/set_config_option').map(l => l.params);
    expect(sent).toEqual([{ configId: 'model', value: 'claude-opus-5-5' }, { configId: 'effort', value: 'high' }]);
    expect((await engine.options('work')).modes.map(m => m.id)).toEqual(['ask', 'auto']);
    await engine.setModelProfile(id, 'claude-fable-5-2', 'medium');
    expect(chat.state()).toMatchObject({ model: 'claude-fable-5-2', effort: 'medium' });
    await expect(engine.setModelProfile(id, 'claude-fable-5-2', 'max')).rejects.toThrow(/effort/);
    await expect(engine.setMode(id, 'bypassPermissions')).rejects.toThrow(/Unknown mode/);
  });

  it('runs codex-acp with the catalog CLI and named home, confirming both values before each prompt', async () => {
    const agent = { id: 'work', name: 'Work', command: 'codex-acp', args: [], env: { CODEX_HOME: dir }, icon: 'codex' as const };
    const log = path.join(dir, 'transport.jsonl');
    const cli = '/fixture/current/codex';
    const model = 'gpt-6.3-astra';
    const req = { provider: 'acp' as const, agent: agent.id, cwd: dir, model, effort: 'persistent', mode: null, images: [], text: 'reply: OK' };
    const open = async (reject = '') => new AcpEngine({
      agents: () => [agent], resolve: async () => STUB, records: await AcpRecords.load(path.join(dir, 'records.json')),
      env: { CODEX_HOME: '/native', PATH: process.env.PATH!, FAKE_ACP_CODEX: '1', FAKE_ACP_PARAMS_LOG: log, FAKE_ACP_REJECT: reject },
      spawn: (file, args, options) => spawn(process.execPath, [file, ...args], options),
      codex: { resolve: async () => cli, read: async (path, env) => {
        expect([path, env.CODEX_HOME]).toEqual([cli, dir]);
        return { models: [{ id: model, label: model, isDefault: true, efforts: ['high', 'persistent'] }], model, effort: 'high', modes: [], mode: '' };
      } },
    });
    const calls = async () => (await fs.readFile(log, 'utf8')).trim().split('\n').map(l => JSON.parse(l)).map(c => [c.method, c.params]);
    engine = await open();
    expect((await engine.options(agent.id)).models[0]?.efforts).toEqual(['high', 'persistent']);
    await expect(engine.start(req)).rejects.toThrow(/hidden/);
    const id = await engine.start(req, { ownerProfile: true });
    await until(() => !engine.busy().length);
    expect((await calls()).slice(-3)).toEqual([
      ['session/set_config_option', { configId: 'model', value: model }],
      ['session/set_config_option', { configId: 'reasoning_effort', value: req.effort }],
      ['session/prompt', { home: dir, cli, model, effort: req.effort }],
    ]);
    const chat = await watch(engine, id);
    expect(chat.state()).toMatchObject({ model, effort: req.effort });
    await engine.setModelProfile(id, model, 'high');
    await engine.send(id, req.text, []);
    await until(() => !engine.busy().length);
    expect((await calls()).at(-1)).toEqual(['session/prompt', { home: dir, cli, model, effort: 'high' }]);
    await engine.stop();
    engine = await open();
    expect((await engine.options(agent.id)).model).toBe(model);
    const reopened = await watch(engine, id);
    expect(reopened.state().model).toBe(model);
    await engine.setModelProfile(id, model, 'high');
    expect(engine.views()[0]).toMatchObject({ model, effort: 'high' });
    for (const reject of ['model', 'effort']) {
      await engine.stop();
      engine = await open(reject);
      await fs.writeFile(log, '');
      await expect(engine.start(req, { ownerProfile: true })).rejects.toThrow(/did not confirm/);
      expect((await calls()).map(c => c[0])).not.toContain('session/prompt');
    }
  });

  it('loads Codex history on the saved model and idles each model independently', async () => {
    const login = { id: 'work', name: 'Work', command: 'codex-acp', args: [], env: { CODEX_HOME: dir }, icon: 'codex' as const };
    const records = await AcpRecords.load(null);
    const astra = 'gpt-6.3-astra', sol = 'gpt-6.2-sol';
    for (const [id, model] of [['a', astra], ['b', sol], ['c', astra]] as const) {
      await records.put({ id, sessionId: id, agent: login.id, agentName: login.name, icon: login.icon, cwd: dir,
        title: id, startedAt: 1, updatedAt: 2, lastPrompt: null, lastAnswer: null, model, mode: null });
    }
    const spawned: string[] = [];
    engine = new AcpEngine({
      agents: () => [login], resolve: async () => STUB, records, idleMs: 30,
      env: { PATH: process.env.PATH!, FAKE_ACP_CODEX: '1' },
      spawn: (file, args, options) => {
        spawned.push(JSON.parse(options.env.CODEX_CONFIG ?? '{}').model);
        return spawn(process.execPath, [file, ...args], options);
      },
    });
    const chats = await Promise.all(['a', 'b', 'c'].map(id => watch(engine, id)));
    expect(chats.map(chat => chat.state().model)).toEqual([astra, sol, astra]);
    expect(spawned.sort()).toEqual([sol, astra]);
    engine.close('b');
    await until(() => !engine.holds(login.id, 'b'));
    expect(engine.holds(login.id, 'a')).toBe(true);
    expect(engine.holds(login.id, 'c')).toBe(true);
    await engine.setModelProfile('a', sol, 'high');
    engine.close('a');
    engine.close('c');
    await until(() => !engine.holds(login.id, 'a'));
    expect((await watch(engine, 'a')).state().model).toBe(sol);
    expect(spawned.at(-1)).toBe(sol);
  });

  it.each(['claude', 'codex'] as const)('binds %s login permissions before the prompt, through changes and reload', async provider => {
    const codex = provider === 'codex';
    const full = codex ? 'agent-full-access' : 'bypassPermissions';
    const strict = codex ? 'read-only' : 'default';
    const auto = codex ? 'workspace-write' : 'auto';
    const config: AcpAgentConfig = { id: 'profile', name: 'Work', command: codex ? 'codex-acp' : 'claude-agent-acp',
      args: [], env: { [codex ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR']: dir }, icon: provider, showInNewSession: true };
    const log = path.join(dir, 'transport.jsonl');
    const file = path.join(dir, 'sessions.json');
    const open = async () => new AcpEngine({
      agents: () => [config], resolve: async () => STUB, records: await AcpRecords.load(file),
      safetyOf: () => 'auto',
      env: { PATH: process.env.PATH!, [codex ? 'FAKE_ACP_CODEX' : 'FAKE_ACP_CLAUDE']: '1',
        FAKE_ACP_MODE_CONFIG: '1', FAKE_ACP_MODE: full, FAKE_ACP_RESET_MODE: '1', FAKE_ACP_PARAMS_LOG: log },
      spawn: (file, args, options) => spawn(process.execPath, [file, ...args], options),
      codex: { resolve: async () => '/fixture/codex', read: async () => { throw new Error('unexpected discovery'); } },
    });
    const req = { provider: 'acp' as const, agent: config.id, cwd: dir, model: null, effort: null, mode: null, images: [], text: 'reply: OK' };
    const prompted = async (mode: string) => {
      await until(() => !engine.busy().length);
      const lines = (await fs.readFile(log, 'utf8')).trim().split('\n').map(l => JSON.parse(l));
      expect(lines.filter(l => l.method === 'session/prompt').at(-1)?.params).toEqual({ mode });
    };
    engine = await open();
    const id = await engine.start({ ...req, safety: 'strict' });
    await prompted(strict);
    const chat = await watch(engine, id);
    expect(chat.state()).toMatchObject({ mode: strict, safety: 'strict' });
    for (const [level, mode] of [['auto', auto], ['turbo', full], ['auto', auto]] as const) {
      await engine.setSafety(id, level);
      expect(chat.state()).toMatchObject({ mode, safety: level });
      await engine.send(id, 'reply: OK', []);
      await prompted(mode);
      if (level === 'turbo') {
        const task = { from: dir, to: '/fixture/other', task: 'Check layout' };
        const decision = engine.askOwner(id, { title: 'Send one task?', detail: task.task, alwaysLabel: null,
          info: { kind: 'other', projectTask: task } });
        const pending = chat.state().items.filter(i => i.kind === 'approval' && i.status === 'pending');
        expect(pending).toHaveLength(1);
        expect(pending[0]).toMatchObject({ info: { projectTask: task } });
        await engine.answerApproval(id, pending[0]!.id, 'deny');
        expect(await decision).toBe('deny');
      }
    }
    await engine.stop();
    engine = await open();
    const resumed = await watch(engine, id);
    expect(resumed.state()).toMatchObject({ mode: auto, safety: 'auto' });
    // Model replay resets this adapter to unrestricted. Rebind the acknowledged Auto.
    await engine.setModelProfile(id, codex ? 'gpt-6.3-astra' : 'claude-opus-5-5', 'high');
    expect(resumed.state()).toMatchObject({ mode: auto, safety: 'auto' });
    await engine.send(id, 'reply: OK', []);
    await prompted(auto);
    await engine.setSafety(id, 'turbo');
    await engine.send(id, 'wait', []);
    await until(() => resumed.state().turn === 'running');
    await engine.setSafety(id, 'auto');
    expect(resumed.state().modeNext ?? null).toEqual(codex ? { allowing: false } : null);
    await engine.interrupt(id);
    await until(() => resumed.state().turn === 'idle');
    expect(resumed.state().modeNext ?? null).toBeNull();
    await expect(engine.start({ ...req, mode: full, safety: 'auto' })).rejects.toThrow(/Unknown mode/);
    await engine.start({ ...req, safety: 'auto' });
    await prompted(auto);
  });

  it('inherits the new login session mode, confirms explicit selections before prompting and restores the pinned selection', async () => {
    const command = path.join(dir, 'claude-agent-acp');
    await fs.symlink(process.execPath, command);
    const log = path.join(dir, 'transport.jsonl');
    const file = path.join(dir, 'sessions.json');
    const config = { ...agent(), command, showInNewSession: true, env: {
      FAKE_ACP_CLAUDE: '1', FAKE_ACP_MODE_CONFIG: '1', FAKE_ACP_MODE: 'auto', FAKE_ACP_PARAMS_LOG: log,
    } };
    const open = async () => new AcpEngine({ agents: () => [config], resolve: async a => a.command,
      env: {}, records: await AcpRecords.load(file) });
    const req = { provider: 'acp' as const, agent: config.id, cwd: dir, model: 'claude-opus-5-5', effort: 'medium', images: [], text: 'write ok.txt' };
    const calls = async () => (await fs.readFile(log, 'utf8')).trim().split('\n').map(l => JSON.parse(l))
      .filter(c => c.method !== 'session/new' && c.method !== 'session/load').map(c => [c.method, c.params]);
    engine = await open();
    expect((await engine.options(config.id)).modes).toEqual([]);
    const first = await engine.start({ ...req, mode: 'plan', safety: 'strict' });
    await until(() => !engine.busy().length);
    expect(await calls()).toEqual([
      ['session/set_config_option', { configId: 'model', value: req.model }],
      ['session/set_config_option', { configId: 'effort', value: req.effort }],
      ['session/set_config_option', { configId: 'permission_mode', value: 'plan' }], ['session/prompt', { mode: 'plan' }],
    ]);
    const options = await engine.options(config.id);
    expect(options.mode).toBe('');
    expect(options.modes.map(m => m.id)).toEqual(['default', 'acceptEdits', 'plan', 'auto']);
    await fs.writeFile(log, '');
    const inherited = await engine.start({ ...req, mode: null });
    await until(() => !engine.busy().length);
    expect((await calls()).at(-1)).toEqual(['session/prompt', { mode: 'auto' }]);
    expect((await calls()).flat(2)).not.toContainEqual({ configId: 'permission_mode', value: 'auto' });
    await engine.stop();
    engine = await open();
    expect((await watch(engine, first)).state().mode).toBe('plan');
    expect((await watch(engine, inherited)).state().mode).toBe('auto');
    await engine.stop();
    Object.assign(config.env, { FAKE_ACP_AUTO_FALLBACK: '1' });
    engine = await open();
    await fs.writeFile(log, '');
    await expect(engine.start({ ...req, mode: 'auto' })).rejects.toThrow(/applied acceptEdits/);
    await expect(engine.start({ ...req, mode: 'bypassPermissions' })).rejects.toThrow(/Unknown mode/);
    expect((await calls()).map(c => c[0])).not.toContain('session/prompt');
    expect(engine.views()).toHaveLength(2);
    const strict = await watch(engine, first);
    await engine.setSafety(first, 'turbo');
    await expect(engine.setSafety(first, 'auto')).rejects.toThrow(/applied acceptEdits/);
    expect(strict.state()).toMatchObject({ safety: 'turbo', mode: 'bypassPermissions' });
  });

  it('backfills a legacy Claude ACP card only from its parent transcript and respects a later model switch', async () => {
    const records = await AcpRecords.load(path.join(dir, 'records.json'));
    const sessionId = 'cccccccc-0000-4000-8000-000000000011';
    const r = { id: 'example', sessionId, agent: 'work', agentName: 'Claude work', icon: 'claude' as const, cwd: '/work/a',
      title: 'Pin appearance', model: null, mode: null, lastPrompt: null, lastAnswer: null, startedAt: 0, updatedAt: 0 };
    await records.put(r);
    engine = new AcpEngine({ agents: () => [{ ...agent(), command: 'claude-agent-acp', id: 'work', env: { CLAUDE_CONFIG_DIR: dir } }],
      resolve: async () => null, env: {}, records });
    await engine.refreshSavedModels();
    expect(engine.views()[0]?.model).toBeNull();
    const folder = path.join(dir, 'projects', '-work-a');
    await fs.mkdir(folder, { recursive: true });
    const line = { sessionId, timestamp: new Date(1000).toISOString(), type: 'assistant', perTurnEffort: 'medium', message: { model: 'claude-opus-5-5' } };
    const file = path.join(folder, sessionId + '.jsonl');
    const rows = [line, { ...line, isSidechain: true }, { ...line, agentId: 'child' }, { ...line, sessionId: 'different' }];
    await fs.writeFile(file, rows.map((v, i) => JSON.stringify(i ? { ...v, message: { model: 'other' } } : v)).join('\n'));
    await engine.refreshSavedModels();
    expect(engine.views()[0]).toMatchObject({ model: 'claude-opus-5-5', effort: 'medium', owner: 'nobody' });
    await records.patch(r.id, { modelSince: 2000, model: 'default', activeModel: null, effort: null });
    await engine.refreshSavedModels();
    expect(engine.views()[0]?.model).toBeNull();
  });

  it('records the unanswered prompt before dispatch and clears it on a real result', async () => {
    const file = path.join(dir, 'acp.json');
    const e = await make({}, await AcpRecords.load(file));
    const id = await start(e, 'wait');
    const chat = await watch(e, id);
    await until(() => chat.state().items.some(i => i.kind === 'assistant'));
    e.close(id);
    expect(e.busy()).toContainEqual({ sessionId: id, reason: 'turn' });
    // Reconstruct from exactly what an abrupt host exit would leave. No close hook writes this copy.
    const checkpoint = path.join(dir, 'checkpoint.json');
    await fs.copyFile(file, checkpoint);
    const fresh = new AcpEngine({ agents: () => [agent()], resolve: async a => a.command, env: {},
      records: await AcpRecords.load(checkpoint) });
    expect(fresh.interruptions.get(id)).toMatchObject({ kind: 'killed' });
    await fresh.stop();
    await e.interrupt(id);
    await until(() => e.busy().length === 0);
    await e.send(id, 'write result.txt', []);
    await until(() => e.busy().length === 0 && e.views()[0]?.lastAnswer?.includes('Wrote') === true);
    await e.stop();
    const reopened = await make({}, await AcpRecords.load(file));
    expect(reopened.interruptions.has(id)).toBe(false);
  });
  it('streams a turn: thought, message, tool calls, plan; a permission card runs a client terminal when allowed', async () => {
    const e = await make();
    const id = await start(e, 'Check the project');
    const chat = await watch(e, id);
    await until(() => chat.state().items.some((i) => i.kind === 'approval'));
    expect(e.busy()).toEqual([{ sessionId: id, reason: 'approval' }]);
    const card = e.views().find((v) => v.id === `acp:${id}`)!;
    expect(card).toMatchObject({ provider: 'acp', state: 'needs_you', need: 'permission', owner: 'here', acp: { id: 'fake', name: 'Fake Agent', icon: 'agent' } });
    const approval = chat.state().items.find((i) => i.kind === 'approval')!;
    expect(approval).toMatchObject({ title: 'Allow this command?', toolItemId: 'tool-run-1', status: 'pending' });
    expect(chat.state().items.find((i) => i.id === 'tool-run-1')).toMatchObject({ status: 'waiting', tool: 'command', target: 'echo fake-ok' });

    await e.answerApproval(id, approval.id, 'allow');
    await until(() => chat.state().turn === 'idle');
    const items = chat.state().items;
    expect(kinds(items)).toEqual(['user', 'reasoning', 'assistant', 'tool', 'tool', 'approval', 'assistant']);
    expect(items[2]).toMatchObject({ kind: 'assistant', text: 'Hello from the fake agent.', streaming: false });
    expect(items[1]).toMatchObject({ kind: 'reasoning', text: 'Thinking it over.', streaming: false });
    expect(items[3]).toMatchObject({ kind: 'tool', tool: 'read', status: 'done', output: '# Fake readme', action: { name: 'Read', target: 'README.md' } });
    expect(items[4]).toMatchObject({ kind: 'tool', tool: 'command', status: 'done', exitCode: 0 });
    expect((items[4] as Extract<ChatItem, { kind: 'tool' }>).output).toContain('fake-ok');
    expect(items[5]).toMatchObject({ status: 'allowed' });
    expect(items[6]).toMatchObject({ kind: 'assistant', text: ' Done. The command printed fake-ok.' });
    expect(chat.state().plan).toEqual([{ step: 'Read the readme', status: 'completed' }, { step: 'Run the check', status: 'completed' }]);
    expect(chat.state().modes.map((m) => m.id)).toEqual(['ask', 'auto']);
    expect(chat.state().models.map((m) => m.id)).toEqual(['fake-fast', 'fake-smart']);
    expect(usage).toMatchObject([{ sessionId: id, agent: 'fake', used: 1200, size: 200000 }]);
    expect(turns).toMatchObject([{ sessionId: id, agent: 'fake', cwd: dir, model: 'fake-fast', turn: items[0]!.id, input: 1000, output: 450, cacheRead: 50, cacheWrite: 0 }]);
    expect(e.views()[0]).toMatchObject({ state: 'idle', lastPrompt: 'Check the project', lastAnswer: ' Done. The command printed fake-ok.' });
    expect(changes).toBeGreaterThan(0);
  });

  it('the card says what the chat says of a finished turn: its outcome, and a Question it asks', async () => {
    const e = await make();
    const id = await start(e, 'reply: Outcome: Blocked\\n\\nNot finished: the e2e run is still going.\\n\\nSuggestion: add a TL;DR rule.');
    await until(() => e.busy().length === 0 && e.views()[0]?.outcome !== undefined);
    // The chat's closing divider reads Blocked from the same items (shared/turnOutcomes.ts); never Done here.
    expect(e.views()[0]).toMatchObject({ state: 'idle', outcome: { kind: 'blocked', declared: true } });
    expect(e.views()[0]!.lastAnswer).not.toMatch(/^Outcome:/);

    await e.send(id, 'reply: Two ways to go.\\n\\nQuestion: Which one?\\n\\n- Small\\n- Large', []);
    await until(() => e.busy().length === 0 && e.views()[0]?.need === 'question');
    expect(e.views()[0]).toMatchObject({ state: 'needs_you', need: 'question', askedInAnswer: true, activity: 'Which one?' });
    expect(e.views()[0]!.outcome).toMatchObject({ kind: 'answer' });

    // A new turn: the last one's outcome and question are no longer the card's.
    await e.send(id, 'wait', []);
    await until(() => e.views()[0]?.state === 'working');
    expect(e.views()[0]!.outcome).toBeUndefined();
    expect(e.views()[0]!.askedInAnswer).toBeUndefined();
    await e.interrupt(id);
  });

  it('work the agent starts on its own after its prompt returned shows as Working, and ends at its result', async () => {
    const e = await make();
    const go = path.join(dir, 'go');
    const id = await start(e, `on its own when ${go}`);
    const chat = await watch(e, id);
    await until(() => e.busy().length === 0 && chat.state().turn === 'idle');
    expect(e.views()[0]!.state).toBe('idle');

    await fs.writeFile(go, '');
    await until(() => e.views()[0]?.state === 'working');
    expect(chat.state().turn).toBe('running');
    expect(e.busy()).toEqual([{ sessionId: id, reason: 'turn' }]);
    // The cost-bearing usage update of its result ends it; the card then says what the chat says.
    await until(() => e.views()[0]?.state === 'idle');
    expect(chat.state().turn).toBe('idle');
    expect(e.views()[0]).toMatchObject({ outcome: { kind: 'blocked' }, lastAnswer: expect.stringContaining('Still waiting on the e2e run.') });
    expect(e.busy()).toEqual([]);
  });

  it('work begun on its own that never reports its end counts as over after a quiet spell', async () => {
    const e = await make({}, undefined, 60_000, 80);
    const go = path.join(dir, 'go');
    const id = await start(e, `on its own when ${go} quietly`);
    const chat = await watch(e, id);
    await until(() => e.busy().length === 0 && chat.state().turn === 'idle');
    await fs.writeFile(go, '');
    await until(() => e.views()[0]?.state === 'working');
    await until(() => e.views()[0]?.state === 'idle');
    expect(chat.state().turn).toBe('idle');
    expect(e.views()[0]!.outcome).toMatchObject({ kind: 'blocked' });
  });

  it('the agent\'s guess at the next message reaches the composer', async () => {
    const e = await make();
    const id = await start(e, 'suggest: Run the e2e tests next');
    const chat = await watch(e, id);
    await until(() => chat.state().nextPrompt === 'Run the e2e tests next');
    expect(e.views()[0]!.state).toBe('idle');
  });

  it('a denied permission fails the tool; Stop answers a waiting permission cancelled and ends the turn', async () => {
    const e = await make();
    const id = await start(e, 'Check');
    const chat = await watch(e, id);
    await until(() => chat.state().items.some((i) => i.kind === 'approval'));
    const first = chat.state().items.find((i) => i.kind === 'approval')!;
    await e.answerApproval(id, first.id, 'deny');
    await until(() => chat.state().turn === 'idle');
    expect(chat.state().items.find((i) => i.id === 'tool-run-1')).toMatchObject({ status: 'denied' });

    await e.send(id, 'Again', []);
    await until(() => chat.state().items.filter((i) => i.kind === 'approval').length === 2);
    await e.interrupt(id);
    await until(() => chat.state().turn === 'idle');
    const items = chat.state().items;
    expect(items.filter((i) => i.kind === 'approval').at(-1)).toMatchObject({ status: 'expired' });
    expect(items.at(-1)).toMatchObject({ kind: 'notice', text: 'Stopped' });
    expect(e.busy()).toEqual([]);
  });

  it('a message during a turn is queued and goes out when the turn ends; modes and models are set over ACP', async () => {
    const e = await make();
    const id = await start(e, 'wait');
    const chat = await watch(e, id);
    await until(() => chat.state().items.some((i) => i.kind === 'assistant'));
    await e.send(id, 'read /nonexistent-for-sure', []);
    expect(chat.state().items.at(-1)).toMatchObject({ kind: 'user', queued: true });
    await e.setMode(id, 'auto');
    expect(chat.state().mode).toBe('auto');
    await e.setModel(id, 'fake-smart');
    expect(chat.state().model).toBe('fake-smart');
    await e.interrupt(id);
    await until(() => chat.state().items.some((i) => i.kind === 'approval'));
    // The queued message reads a path outside the folder: the owner is asked first.
    const ask = chat.state().items.filter((i) => i.kind === 'approval').at(-1)!;
    expect(ask).toMatchObject({ title: 'Allow Fake Agent to read a file outside the project folder?' });
    await e.answerApproval(id, ask.id, 'deny');
    await until(() => chat.state().turn === 'idle' && chat.state().items.at(-1)?.kind === 'assistant');
    expect(chat.state().items.at(-1)).toMatchObject({ kind: 'assistant', text: expect.stringContaining('Could not read: The owner did not allow reading') });
    expect((await e.options('fake')).modes.map((m) => m.id)).toEqual(['ask', 'auto']);
  });

  it('a turn cut off by a limit or an error sends no queued message: it is held, the chat says so, the card is interrupted', async () => {
    const e = await make();
    const gate = path.join(dir, 'gate-1');
    const id = await start(e, `limit when ${gate}`);
    const chat = await watch(e, id);
    await until(() => chat.state().items.some((i) => i.kind === 'assistant'));
    await e.send(id, 'write queued.txt', []);
    expect(chat.state().items.at(-1)).toMatchObject({ kind: 'user', queued: true });
    await fs.writeFile(gate, '');
    await until(() => chat.state().turn === 'idle');
    // Give a wrongly dispatched message time to reach the agent.
    await new Promise((r) => setTimeout(r, 200));
    expect(chat.state().turn).toBe('idle');
    await expect(fs.access(path.join(dir, 'queued.txt'))).rejects.toThrow();
    const tail = chat.state().items.slice(-3);
    expect(tail[0]).toMatchObject({ kind: 'user', text: 'write queued.txt', queued: false });
    expect(tail[1]).toMatchObject({ kind: 'notice', level: 'warn', text: 'Fake Agent stopped: the reply reached its length limit.' });
    expect(tail[2]).toMatchObject({ kind: 'notice', level: 'warn', text: 'Your queued message was not sent. Send again when you are ready.' });
    expect(e.interruptions.get(id)).toMatchObject({ kind: 'limit', reason: 'Fake Agent stopped: the reply reached its length limit.' });

    // An error ending the prompt (a usage limit the agent names) holds the queue the same way.
    const gate2 = path.join(dir, 'gate-2');
    await e.send(id, `fail when ${gate2}`, []);
    expect(e.interruptions.has(id)).toBe(false);
    await until(() => chat.state().turn === 'running' && chat.state().items.at(-1)?.kind === 'assistant');
    await e.send(id, 'write queued2.txt', []);
    await e.send(id, 'write queued3.txt', []);
    await fs.writeFile(gate2, '');
    await until(() => chat.state().turn === 'idle');
    await new Promise((r) => setTimeout(r, 200));
    await expect(fs.access(path.join(dir, 'queued2.txt'))).rejects.toThrow();
    const notices = chat.state().items.filter((i) => i.kind === 'notice').slice(-2);
    expect(notices[0]).toMatchObject({ level: 'error', text: expect.stringContaining('Usage limit reached') });
    expect(notices[1]).toMatchObject({ text: 'Your 2 queued messages were not sent. Send again when you are ready.' });
    expect(e.interruptions.get(id)).toMatchObject({ kind: 'limit', reason: expect.stringContaining('Usage limit reached') });
    expect(chat.state().items.filter((i) => i.kind === 'user' && i.queued)).toEqual([]);

    // Sending again goes out at once, and the interruption clears.
    await e.send(id, 'write again.txt', []);
    await until(() => chat.state().turn === 'idle' && chat.state().items.at(-1)?.kind === 'assistant');
    expect(chat.state().items.at(-1)).toMatchObject({ text: 'Wrote again.txt' });
    expect(e.interruptions.has(id)).toBe(false);
  });

  it('the agent crashing mid-turn holds a queued message too, after saying it stopped', async () => {
    const e = await make();
    const id = await start(e, 'wait');
    const chat = await watch(e, id);
    await until(() => chat.state().items.some((i) => i.kind === 'assistant'));
    await e.send(id, 'wait', []);
    const { execSync } = await import('node:child_process');
    execSync(`pkill -f ${JSON.stringify(STUB)}`);
    await until(() => chat.state().owner === 'nobody');
    const tail = chat.state().items.slice(-2);
    expect(tail[0]).toMatchObject({ kind: 'notice', level: 'error', text: expect.stringContaining('stopped unexpectedly') });
    expect(tail[1]).toMatchObject({ kind: 'notice', text: 'Your queued message was not sent. Send again when you are ready.' });
    expect(e.interruptions.get(id)).toMatchObject({ kind: 'killed' });
  });

  it('fs requests inside the folder need no approval, through a symlink out they do', async () => {
    const e = await make();
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'acp-outside-'));
    await fs.writeFile(path.join(outside, 'secret.txt'), 'secret\n');
    await fs.symlink(outside, path.join(dir, 'link'));
    const id = await start(e, 'write notes.txt');
    const chat = await watch(e, id);
    await until(() => chat.state().turn === 'idle');
    expect(await fs.readFile(path.join(dir, 'notes.txt'), 'utf8')).toBe('written by the fake agent\n');
    expect(chat.state().items.some((i) => i.kind === 'approval')).toBe(false);
    await e.send(id, `read ${path.join(dir, 'link', 'secret.txt')}`, []);
    await until(() => chat.state().items.some((i) => i.kind === 'approval'));
    const ask = chat.state().items.find((i) => i.kind === 'approval')!;
    expect(ask.kind === 'approval' && ask.detail).toContain(await fs.realpath(path.join(outside, 'secret.txt')));
    await e.answerApproval(id, ask.id, 'allow');
    await until(() => chat.state().turn === 'idle');
    expect(chat.state().items.at(-1)).toMatchObject({ kind: 'assistant', text: 'Read: secret' });
    await fs.rm(outside, { recursive: true, force: true });
  });

  it('forgets a retired agent session after its card ages out of the records', async () => {
    const records = await AcpRecords.load(null);
    const e = await make({ FAKE_ACP_NO_LOAD: '1' }, records, 10);
    const id = await start(e, 'write a.txt');
    const chat = await watch(e, id);
    await until(() => chat.state().turn === 'idle');
    const first = records.get(id)!;
    for (let i = 0; i < 500; i++) await records.put({ ...first, id: 'other-' + i });
    expect(records.get(id)).toBeUndefined();
    e.close(id);
    await until(() => !e.owned().has(id));
    expect(e['runs'].has(id)).toBe(false);
  });

  it('delivers pre-registration updates and releases the unclaimed ones after session/new', async () => {
    const e = await make({ FAKE_ACP_EARLY: '1' });
    const id = await start(e, 'write a.txt');
    const chat = await watch(e, id);
    expect(chat.state().items[0]).toMatchObject({ kind: 'assistant', text: 'Before registration' });
    const conn = e['runs'].get(id)!.conn!;
    expect(e['starts'].get(conn)?.updates.size).toBe(0);
    await until(() => chat.state().turn === 'idle');
  });

  it.each([true, false])('releases closed history on idle shutdown only when it can replay (load=%s)', async canLoad => {
    const e = await make(canLoad ? {} : { FAKE_ACP_NO_LOAD: '1' }, undefined, 10);
    const id = await start(e, 'write a.txt');
    const chat = await watch(e, id);
    await until(() => chat.state().turn === 'idle');
    const items = chat.state().items;
    expect(items.length).toBeGreaterThan(0);
    e.close(id);
    await until(() => !e.owned().has(id));
    // Inspect the idle engine between closing and reopening. Either could otherwise mask retention.
    expect(e['runs'].get(id)?.state.items.length ?? 0).toBe(canLoad ? 0 : items.length);
    const reopened = await watch(e, id);
    if (canLoad) expect(reopened.state().items.at(-1)).toMatchObject({ text: 'An earlier answer' });
    else expect(reopened.state().items).toEqual(items);
  });

  it('a past session loads its history into the chat; an agent without session/load opens read-only and says so', async () => {
    const records = await AcpRecords.load(null);
    const e = await make({}, records);
    const id = await start(e, 'write a.txt');
    const chat = await watch(e, id);
    await until(() => chat.state().turn === 'idle');
    await e.stop();

    // The app again: a new engine over the same records loads the session from the agent.
    const again = await make({}, records);
    expect(again.views()[0]).toMatchObject({ id: `acp:${id}`, owner: 'nobody', state: 'idle' });
    const reopened = await watch(again, id);
    expect(kinds(reopened.state().items)).toEqual(['user', 'assistant']);
    expect(reopened.state()).toMatchObject({ owner: 'here', banner: null });
    await again.stop();

    const noLoad = await make({ FAKE_ACP_NO_LOAD: '1' }, records);
    const ro = await watch(noLoad, id);
    expect(ro.state()).toMatchObject({ owner: 'nobody', banner: expect.stringContaining("Fake Agent can't reopen past conversations") });
    await expect(noLoad.send(id, 'hello', [])).rejects.toThrow("can't reopen past conversations");
  });

  it('a session reopened after a relaunch keeps the mode picked for it, not the agent\'s default', async () => {
    const records = await AcpRecords.load(null);
    const e = await make({}, records);
    const id = await start(e, 'write a.txt');
    const chat = await watch(e, id);
    await until(() => chat.state().turn === 'idle');
    await e.setMode(id, 'auto');
    await e.stop();
    // The new process loads it in its own default (ask); the picked Auto is put back.
    const again = await make({}, records);
    const reopened = await watch(again, id);
    await until(() => reopened.state().owner === 'here');
    expect(reopened.state().mode).toBe('auto');
  });

  it('an agent hidden from New session starts nothing new, while its existing sessions still render, open and continue', async () => {
    let config: AcpAgentConfig = { ...agent(), id: 'claude-acp', name: 'Claude Code (ACP)', icon: 'claude', showInNewSession: true };
    const e = new AcpEngine({
      agents: () => [config], resolve: async (a) => a.command, env: { PATH: process.env.PATH ?? '' },
      records: await AcpRecords.load(null), shell: '/bin/sh', idleMs: 60_000,
    });
    engine = e;
    const id = await e.start({ provider: 'acp', agent: 'claude-acp', cwd: dir, model: null, effort: null, mode: null, text: 'write a.txt', images: [] });
    const chat = await watch(e, id);
    await until(() => chat.state().turn === 'idle');

    config = { ...config, showInNewSession: undefined }; // the Claude adapter's default: hidden
    await expect(e.start({ provider: 'acp', agent: 'claude-acp', cwd: dir, model: null, effort: null, mode: null, text: 'hi', images: [] }))
      .rejects.toThrow('Claude Code (ACP) is hidden from New session. Turn on "Show in New session"');
    expect(e.views()).toMatchObject([{ id: `acp:${id}`, provider: 'acp', acp: { id: 'claude-acp', name: 'Claude Code (ACP)', icon: 'claude' } }]);
    await e.send(id, 'write b.txt', []);
    await until(() => chat.state().turn === 'idle' && chat.state().items.at(-1)?.kind === 'assistant');
    expect(chat.state().items.at(-1)).toMatchObject({ text: 'Wrote b.txt' });
  });

  it('a missing command says it is not installed; an unknown agent is refused', async () => {
    const e = new AcpEngine({ agents: () => [agent()], resolve: async () => null, env: {}, records: await AcpRecords.load(null) });
    engine = e;
    await expect(start(e, 'hi')).rejects.toThrow('Fake Agent is not installed');
    await expect(e.start({ provider: 'acp', agent: 'nope', cwd: dir, model: null, effort: null, mode: null, text: 'hi', images: [] }))
      .rejects.toThrow('No ACP agent "nope" in Settings');
  });

  it('the agent dying mid-turn fails what ran, says so, and the next message starts it again', async () => {
    const e = await make();
    const id = await start(e, 'wait');
    const chat = await watch(e, id);
    await until(() => chat.state().items.some((i) => i.kind === 'assistant'));
    // The fake agent is the only child process of this test with the stub's path.
    const { execSync } = await import('node:child_process');
    execSync(`pkill -f ${JSON.stringify(STUB)}`);
    await until(() => chat.state().turn === 'idle' && chat.state().owner === 'nobody');
    expect(chat.state().items.at(-1)).toMatchObject({ kind: 'notice', level: 'error', text: expect.stringContaining('Fake Agent stopped unexpectedly') });
    await e.send(id, 'write b.txt', []);
    await until(() => chat.state().turn === 'idle' && chat.state().items.at(-1)?.kind === 'assistant');
    expect(chat.state().items.at(-1)).toMatchObject({ text: 'Wrote b.txt' });
  });
});

describe('communication rules over ACP', () => {
  it('go in _meta.systemPrompt.append on session/new and session/load, read fresh; nothing when off', async () => {
    const log = path.join(dir, 'params.jsonl');
    const records = await AcpRecords.load(null);
    let rules: string | null = 'Be terse. $(whoami) "q"';
    const build = () => new AcpEngine({
      agents: () => [agent({ FAKE_ACP_PARAMS_LOG: log })], resolve: async (a) => a.command, env: { PATH: process.env.PATH ?? '' },
      records, shell: '/bin/sh', idleMs: 60_000, rules: () => rules,
    });
    const read = async () => (await fs.readFile(log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { method: string; params: Record<string, unknown> });
    engine = build();
    const id = await engine.start({ provider: 'acp', agent: 'fake', cwd: dir, model: null, effort: null, mode: null, text: 'write a.txt', images: [] });
    const chat = await watch(engine, id);
    await until(() => chat.state().turn === 'idle');
    expect((await read())[0]).toEqual({ method: 'session/new', params: { cwd: dir, mcpServers: [], _meta: { systemPrompt: { append: rulesBlock('Be terse. $(whoami) "q"') } } } });
    await engine.stop();

    // Edited, then the app again: the reopened session's session/load carries the new text.
    rules = 'Shorter.';
    engine = build();
    await watch(engine, id);
    const load = (await read()).find((l) => l.method === 'session/load');
    expect(load?.params._meta).toEqual({ systemPrompt: { append: rulesBlock('Shorter.') } });
    await engine.stop();

    // Off: nothing extra.
    rules = null;
    engine = build();
    await engine.start({ provider: 'acp', agent: 'fake', cwd: dir, model: null, effort: null, mode: null, text: 'write a.txt', images: [] });
    expect((await read()).at(-1)).toEqual({ method: 'session/new', params: { cwd: dir, mcpServers: [] } });
  });

  it('acpRulesMeta: the bounded block, or nothing', () => {
    expect(acpRulesMeta(null)).toEqual({});
    expect(acpRulesMeta('x')).toEqual({ _meta: { systemPrompt: { append: rulesBlock('x') } } });
  });
});

it('keeps an unrelated ACP login usable and refuses logout while the selected adapter has a live turn', async () => {
  const e = await make();
  const releaseOther = await e.reserveLogins(a => a.id === 'other-profile');
  const id = await start(e, 'Check the project');
  const chat = await watch(e, id);
  await until(() => chat.state().items.some(i => i.kind === 'approval'));
  releaseOther();
  await expect(e.reserveLogins(a => a.id === 'fake')).rejects.toThrow('current turn');
  expect(e.busy()).toEqual([{ sessionId: id, reason: 'approval' }]);
});

it('uses the discovered executable and named Claude directory for a future model, through the first prompt', async () => {
  const config = { id: 'named', name: 'Named', command: 'claude-agent-acp', args: [], env: { CLAUDE_CONFIG_DIR: dir }, icon: 'claude' as const, showInNewSession: true };
  const log = path.join(dir, 'named.jsonl');
  const model = 'arbitrary-new-model';
  const cli = '/fixture/updated/claude';
  engine = new AcpEngine({
    agents: () => [config], resolve: async () => STUB, records: await AcpRecords.load(null),
    env: { PATH: process.env.PATH!, FAKE_ACP_CLAUDE: '1', FAKE_ACP_PARAMS_LOG: log },
    spawn: (file, args, options) => {
      expect(options.env).toMatchObject({ CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_EXECUTABLE: cli });
      return spawn(process.execPath, [file, ...args], options);
    },
    claude: { resolve: async () => ({ path: cli, revision: 'fixture' }), read: async env => {
      expect(env.CLAUDE_CONFIG_DIR).toBe(dir);
      return { models: [{ id: model, label: 'Future', efforts: ['medium'], isDefault: true }], model, effort: 'medium', mode: '', modes: [] };
    } },
  });
  const options = await engine.options(config.id);
  await engine.start({ provider: 'acp', agent: config.id, cwd: dir, model: options.model, effort: options.effort, mode: null, text: 'reply: OK', images: [] });
  await until(() => !engine.busy().length);
  const sent = (await fs.readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(e => e.method === 'session/set_config_option');
  expect(sent.map(e => e.params)).toEqual([{ configId: 'model', value: model }, { configId: 'effort', value: 'medium' }]);
});
