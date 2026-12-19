// Real project MCP tools, ChatHub, SafetyDesk and engines. Only the provider transports,
// renderer boundary and canvas discovery are fixtures. No user settings or processes.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, expect, it, vi } from 'vitest';
import { callCanvasTool, codexAgentOptions } from '../server/agent/codex.ts';
import { agentExtras } from '../server/agent/agent.ts';
import { projectProfile, type ProjectActions } from '../server/agent/project.ts';
import type { CanvasApi } from '../server/agent/tools.ts';
import { SafetyDesk } from '../server/safety/desk.ts';
import { SessionsFile } from '../server/sessionsFile.ts';
import { SettingsFile } from '../server/settingsFile.ts';
import { ClaudeEngine } from '../server/engines/claude/engine.ts';
import { FakeSdk, SESSION_ID as claudeId } from '../server/engines/claude/fakeSdk.ts';
import { CodexEngine } from '../server/engines/codex/engine.ts';
import { FakeAppServer, THREAD_ID } from '../server/engines/codex/fakeAppServer.ts';
import { AcpEngine } from '../server/engines/acp/engine.ts';
import { AcpRecords } from '../server/engines/acp/records.ts';
import type { AccessRequest } from '../shared/accessRequest.ts';
import { session } from '../web/src/testSession.ts';
import { ChatHub, chatRouter } from './chats.ts';
import { applySafety, sessionCommands } from './sessionCommands.ts';
import { validate } from './ipc.ts';
import { CODEX_STRICT_PROFILE } from '../server/safety/providers.ts';
import { chooseSafety, initialForm, ownerDraft, startRequest, switchProvider } from '../web/src/newSession/form.ts';
import { AccessRequests } from './accessRequests.ts';

const origin = 'project-1';
const codexId = 'codex:' + THREAD_ID;
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

async function setup(adapter: 'claude' | 'codex' = 'claude') {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'batch-access-')));
  cleanup.push(() => fs.rm(dir, { recursive: true, force: true }));
  const folder = path.join(dir, 'project');
  const linked = path.join(dir, 'linked');
  const history = path.join(dir, 'projects', '-work-demo');
  await Promise.all([folder, linked, history].map(d => fs.mkdir(d, { recursive: true })));
  const transcript = await fs.readFile('fixtures/claude/history-basic.jsonl', 'utf8');
  await fs.writeFile(path.join(history, claudeId + '.jsonl'), transcript.replaceAll('/work/demo', folder));
  const sessions = await SessionsFile.load(null);
  const role = { id: origin, connection: 'claude-login' as const, folder };
  await sessions.recordProject(role);
  const sdk = new FakeSdk();
  const rpc = new FakeAppServer();
  rpc.thread.cwd = linked;
  const config = { id: 'work', name: 'Work login', command: adapter === 'claude' ? 'claude-agent-acp' : 'codex-acp',
    icon: adapter, showInNewSession: true, args: [], env: { [adapter === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME']: dir } };
  // The engine crash suite terminates processes by the original fixture pathname.
  const stub = path.join(dir, 'access-agent.mjs');
  await fs.copyFile('fixtures/acp/fake-agent.mjs', stub);
  const transport = path.join(dir, 'transport.jsonl');
  const acp = new AcpEngine({
    agents: () => [config], resolve: async () => stub,
    records: await AcpRecords.load(null), env: { PATH: process.env.PATH!,
      [adapter === 'claude' ? 'FAKE_ACP_CLAUDE' : 'FAKE_ACP_CODEX']: '1', FAKE_ACP_MODE_CONFIG: '1',
      FAKE_ACP_MODE: adapter === 'codex' ? 'workspace-write' : 'auto', FAKE_ACP_PARAMS_LOG: transport },
    spawn: (file, args, options) => spawn(process.execPath, [file, ...args], options),
    codex: { resolve: async () => '/fixture/codex', read: async () => { throw new Error('unexpected discovery'); } },
  });
  const claude = new ClaudeEngine({ sdk, claudeHome: dir, safetyOf: () => 'auto' });
  const codex = new CodexEngine({ codexPath: '/fake/codex', spawn: rpc.spawn, home: dir, safetyOf: () => 'auto' });
  const all = { claude, codex, acp };
  cleanup.push(async () => { await Promise.all(Object.values(all).map(e => e.stop())); });
  const cards = [session({ id: claudeId, cwd: folder, name: 'Release notes' }),
    session({ id: codexId, cwd: linked, name: 'Verify build', provider: 'codex' }),
    session({ id: 'outside', cwd: dir }), session({ id: 'canvas', cwd: folder }),
    session({ id: 'external', cwd: folder, owner: 'elsewhere' }), session({ id: 'acp:missing', provider: 'acp', cwd: folder })];
  const addLogin = async () => {
    const id = await acp.start({ provider: 'acp', agent: 'work', cwd: folder, model: null, effort: null, mode: null,
      images: [], text: 'reply: OK', safety: 'strict' });
    await vi.waitFor(() => expect(acp.busy()).toHaveLength(0));
    const card = acp.views()[0]!;
    cards.push(card);
    return { id, card };
  };
  const provider = (id: string) => cards.find(c => c.id === id)?.provider;
  const coordinator = (id: string) => !!sessions.role(id) || id === 'canvas';
  const chats = new ChatHub({ route: chatRouter(provider, all), stream: () => () => {} });
  const saved = (id: string) => sessions.settings(id);
  const desk = new SafetyDesk({ provider: id => provider(id) ?? null, coordinator, saved, own: async () => null,
    save: (id, patch) => sessions.setSettings(id, patch), apply: applySafety(chats) });
  const settings = await SettingsFile.load(null);
  const commands = sessionCommands({ chats, sessions, settings, all, desk, policyOn: false,
    models: { liveProfiles: vi.fn(), pairsFor: vi.fn(), resolved: vi.fn() }, folder: async () => 'dir', checkLogin: vi.fn(),
    isCoordinator: coordinator, started: vi.fn(), changed: vi.fn(), logSaveError: vi.fn() });
  const roots = [folder, linked];
  const folders = async () => roots;
  const published: AccessRequest[] = [];
  const access = new AccessRequests({ sessions: () => cards, role: id => sessions.role(id), coordinator, folders,
    saved, acp, chats, commands, publish: view => published.push(view) });
  const actions: ProjectActions = { sessions: () => cards, folders, isOrchestrator: coordinator,
    create: vi.fn(), options: vi.fn(), send: vi.fn(), rename: vi.fn(), attachments: vi.fn(),
    setSafety: (id, level) => commands.setSafety(id, level, 'agent'),
    requestFullAccess: (from, root, ids) => access.prepare(from, root, ids) };
  const profile = projectProfile({ folder, connection: role.connection }, actions);
  profile.bind!(origin);
  const extras = agentExtras({ cwd: dir, api: {} as CanvasApi })(folder, profile)!;
  const server = (extras.mcpServers!.canvas as unknown as { instance: { connect(t: unknown): Promise<void> } }).instance;
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'fixture', version: '1' });
  await client.connect(a);
  cleanup.push(() => client.close());
  const call = (ids: string[]) => client.callTool({ name: 'request_full_access', arguments: { ids } });
  const view = () => access.current(origin)!;
  const approve = () => access.decide(origin, view().id, 'approve');
  return { commands, settings, folder, transport, access, call, approve, profile, client, view, saved, sessions, published, roots, cards, sdk, rpc, chats, claude, codex, acp, addLogin, config };
}

it.each(['claude', 'codex'] as const)('reviews only selected chats and applies through both native engines and the %s ACP adapter', async adapter => {
  const f = await setup(adapter);
  const { card, id } = await f.addLogin();
  f.sdk.refuseBypass = true;
  await f.chats.open(claudeId);
  await f.claude.send(claudeId, 'Run checks', []);
  await f.chats.open(codexId);
  await f.codex.setMode(THREAD_ID, 'auto');
  await f.codex.send(THREAD_ID, 'Run checks', []);
  const process = f.sdk.last;
  const waiting = process.ask('Bash', { command: 'echo fixture' }, { toolUseID: 'already-waiting' });
  await vi.waitFor(() => expect(f.claude.busy()[0]?.reason).toBe('approval'));
  f.chats.close(codexId);
  const result = await f.call([claudeId, codexId, card.id, 'external', 'acp:missing', claudeId]);
  expect(result.isError).toBeFalsy();
  expect(f.published).toHaveLength(1);
  const review = f.published[0]!;
  expect(review.status).toBe('pending');
  expect(review.rows.map(r => r.status)).toEqual(['ready', 'ready', 'ready', 'unsupported', 'unsupported']);
  expect(review.rows[2]?.current).toContain('Strict');
  expect(f.saved(claudeId).safety).toBeUndefined();
  expect(f.acp.permissionState(id)?.safety).toBe('strict');
  review.rows[0]!.id = 'outside';
  const first = f.approve();
  await expect(f.approve()).rejects.toThrow(/pending/);
  await first;
  expect(f.view().rows.slice(0, 3).map(r => [r.status, r.detail])).toEqual([
    ['applied', expect.stringMatching(/Next turn/)], ['applied', expect.stringMatching(/Next turn/)], ['applied', 'Applied'],
  ]);
  expect(f.saved('outside').safety).toBeUndefined();
  expect(f.saved(claudeId)).toMatchObject({ safety: 'turbo', mode: 'bypassPermissions' });
  expect(f.saved(codexId)).toMatchObject({ safety: 'turbo', mode: 'full-access' });
  expect(f.saved(card.id)).toMatchObject({ safety: 'turbo', mode: null });
  expect(f.acp.permissionState(id)?.mode).toBe(adapter === 'claude' ? 'bypassPermissions' : 'agent-full-access');
  expect(f.sdk.last).toBe(process);
  expect(f.rpc.requests('turn/start')).toHaveLength(1);
  expect(f.codex.permissionState(THREAD_ID)?.modeNext?.allowing).toBe(true);
  const prompt = f.chats.state(claudeId)!.items.find(i => i.kind === 'approval' && i.status === 'pending')!;
  await f.claude.answerApproval(claudeId, prompt.id, 'deny');
  await waiting;
});

it('denies cross-project, planned, missing and coordinator targets, agent raises, replay and forged decisions', async () => {
  const f = await setup();
  for (const id of ['outside', 'plan:next', 'missing', 'canvas', origin]) expect((await f.call([claudeId, id])).isError).toBe(true);
  expect(f.published).toHaveLength(0);
  expect((await f.client.listTools()).tools.map(t => t.name).filter(n => n.includes('access'))).toEqual(['request_full_access']);
  const set = (level: string) => f.client.callTool({ name: 'set_safety', arguments: { id: claudeId, level } });
  expect((await set('turbo')).isError).toBe(true);
  await f.call([claudeId]);
  const request = f.view().id;
  expect((await f.call([codexId])).isError).toBe(true);
  await expect(f.access.decide('another', request, 'approve')).rejects.toThrow();
  await expect(f.access.decide(origin, request, { action: 'approve', ids: [codexId] })).rejects.toThrow();
  await f.access.decide(origin, request, 'cancel');
  expect(f.view().status).toBe('cancelled');
  await expect(f.approve()).rejects.toThrow();
  await f.call([codexId]);
  await expect(f.access.decide(origin, request, 'approve')).rejects.toThrow();
  expect(f.saved(claudeId).safety).toBeUndefined();
  expect(f.saved(codexId).safety).toBeUndefined();
  expect((await set('strict')).isError).toBeFalsy();
  expect((await set('auto')).isError).toBe(true);
});

it('reports a provider rejection and skips a changed profile while applying an independent chat', async () => {
  const f = await setup();
  const { card } = await f.addLogin();
  await f.chats.open(claudeId);
  await f.claude.send(claudeId, 'Run checks', []);
  f.sdk.last.setPermissionMode = async () => { throw new Error('Disabled by policy'); };
  await f.call([claudeId, card.id, codexId]);
  f.config.env.CLAUDE_CONFIG_DIR = '/changed';
  await f.approve();
  expect(f.view().rows.map(r => r.status)).toEqual(['failed', 'stale', 'applied']);
  expect(f.view().rows[0]?.detail).toMatch(/policy/);
  expect(f.saved(claudeId).safety).toBeUndefined();
  expect(f.saved(card.id).safety).toBeUndefined();
  expect(f.saved(codexId).safety).toBe('turbo');
});

it('rechecks the worker after opening, plus linked worktree membership and the originating role', async () => {
  const f = await setup();
  await f.call([claudeId, codexId]);
  f.roots.pop();
  const open = f.claude.open.bind(f.claude);
  vi.spyOn(f.claude, 'open').mockImplementation(async (...args) => {
    await f.sessions.setSettings(claudeId, { safety: 'strict' });
    return open(...args);
  });
  await f.approve();
  expect(f.view().rows.map(r => r.status)).toEqual(['stale', 'stale']);
  expect(f.saved(claudeId).safety).toBe('strict');
  expect(f.saved(codexId).safety).toBeUndefined();
  await f.call([claudeId]);
  await f.sessions.moveProject(origin, { id: 'replacement', connection: 'codex-login' });
  await f.approve();
  expect(f.view().rows[0]?.status).toBe('stale');
  expect(f.saved(claudeId).safety).toBe('strict');
});

it('expires a review and refuses a target replaced under the same id', async () => {
  const f = await setup();
  await f.call([claudeId]);
  f.cards[0]!.startedAt++;
  await f.approve();
  expect(f.view().rows[0]?.status).toBe('stale');
  await f.call([claudeId]);
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 601_000);
  await f.approve();
  expect(f.view().status).toBe('expired');
  expect(f.saved(claudeId).safety).toBeUndefined();
});

it('supports Codex threads whose original tool list predates the review without granting any new action', async () => {
  const f = await setup();
  const api = {} as CanvasApi;
  const agent = { api, cwd: '/fixture', auth: { command: '', args: [] } };
  const cwd = f.roots[0]!;
  expect(codexAgentOptions(agent, cwd, true, f.profile)).toMatchObject({ dynamicTools: expect.arrayContaining([expect.objectContaining({ name: 'request_full_access' })]) });
  expect(codexAgentOptions(agent, cwd, false, f.profile)).toMatchObject({ developerInstructions: expect.stringContaining('review:') });
  const call = (id: string) => callCanvasTool(api, { threadId: origin, turnId: '1', callId: '1', namespace: null,
    tool: 'set_safety', arguments: { id, level: 'turbo' } }, null, f.profile.tools);
  expect((await call(claudeId)).isError).toBe(true);
  expect((await call('review:bad')).isError).toBe(true);
  expect((await call('review:' + JSON.stringify(['outside']))).isError).toBe(true);
  expect((await call('review:' + JSON.stringify([claudeId, codexId]))).isError).toBe(false);
  expect(f.view().status).toBe('pending');
  expect(f.saved(claudeId).safety).toBeUndefined();
  expect(f.saved(codexId).safety).toBeUndefined();
});

it('skips a later turn and does not expand a reviewed batch when an unavailable chat becomes eligible', async () => {
  const f = await setup();
  await f.call([claudeId, 'external']);
  f.cards[0]!.state = 'working';
  f.cards.find(c => c.id === 'external')!.owner = 'nobody';
  await f.approve();
  expect(f.view().rows.map(r => r.status)).toEqual(['stale', 'unsupported']);
  expect(f.saved(claudeId).safety).toBeUndefined();
  expect(f.saved('external').safety).toBeUndefined();
});

it('treats an existing grant as a no-op and never publishes an actionable empty review', async () => {
  const f = await setup();
  await f.sessions.setSettings(claudeId, { safety: 'turbo', mode: 'bypassPermissions' });
  await f.call([claudeId, 'acp:missing']);
  expect(f.view().status).toBe('complete');
  expect(f.view().rows.map(r => r.status)).toEqual(['unchanged', 'unsupported']);
  await expect(f.approve()).rejects.toThrow(/pending/);
  expect(f.claude.permissionState(claudeId)).toBeUndefined();
});

// Exercise the same engines and SafetyDesk as the existing-chat approval fixture.
// The preference is applied to the owner draft, never in shared command routing.
for (const provider of ['claude', 'codex'] as const) {
  const codex = provider === 'codex';
  it.each(['strict', 'auto', 'turbo', 'unset', 'agent'] as const)(provider + ' launch from new chat (%s)', async choice => {
    const { commands, settings, folder, sdk, rpc, saved } = await setup(provider);
    rpc.config = { sandbox_mode: 'danger-full-access', approval_policy: 'never' };
    const modes = codex ? ['read-only', 'auto', 'full-access'] : ['default', 'auto', 'bypassPermissions'];
    const opts = { mode: codex ? 'full-access' : 'auto', modes: modes.map(id => ({ id, label: id })), model: null, models: [], effort: null };
    if (choice !== 'unset') await settings.update(validate.settings({ newChatSafety: choice === 'strict' ? 'strict' : 'turbo' }));
    let draft = switchProvider({ ...initialForm(provider, folder), text: 'fixture' }, provider, opts);
    if (choice === 'auto') draft = chooseSafety(chooseSafety(draft, opts, 'strict'), opts, 'auto');
    const req = validate.newSession(startRequest(ownerDraft(draft, opts, settings.get().newChatSafety).form, opts));
    const id = await commands.start(req, { by: choice === 'agent' ? 'agent' : 'owner' });
    const level = choice === 'strict' || choice === 'turbo' ? choice : 'auto';
    expect(saved(id).safety).toBe(level);
    if (codex) {
      const approvalPolicy = level === 'strict' ? 'untrusted' : level === 'turbo' ? 'never' : 'on-request';
      const strict = { permissions: CODEX_STRICT_PROFILE };
      expect(rpc.requests('thread/start')[0]).toMatchObject({ approvalPolicy, ...(level === 'strict' ? strict :
        { sandbox: level === 'turbo' ? 'danger-full-access' : 'workspace-write' }) });
      const turn = rpc.requests('turn/start')[0];
      // A matching Full access config inherits the confirmed thread preset.
      if (level === 'turbo') {
        expect(turn).toBeDefined();
        expect(turn).not.toHaveProperty('sandboxPolicy');
      } else expect(turn).toMatchObject({ approvalPolicy, ...(level === 'strict' ? strict : { sandboxPolicy: { type: 'workspaceWrite' } }) });
    } else {
      expect(sdk.last.options.permissionMode).toBe(level === 'strict' ? 'default' : level === 'turbo' ? 'bypassPermissions' : 'auto');
      if (level === 'strict') expect(sdk.last.options.sandbox).toMatchObject({ enabled: true, failIfUnavailable: true });
      else expect(sdk.last.options.sandbox).toBeUndefined();
    }
  });

  it.each(['strict', 'auto', 'turbo'] as const)(provider + ' named profile applies %s after model selection', async newChatSafety => {
    const { commands, settings, folder, transport, acp, saved } = await setup(provider);
    await settings.update({ newChatSafety });
    const draft = { ...initialForm('acp', folder), agent: 'work', text: 'reply: OK',
      model: codex ? 'gpt-6.3-astra' : 'claude-opus-5-5', effort: 'high' };
    const req = validate.newSession(startRequest(ownerDraft(draft, null, settings.get().newChatSafety).form, null));
    const id = await commands.start(req, { by: 'owner' });
    expect(saved(id).safety).toBe(newChatSafety);
    await vi.waitFor(() => expect(acp.busy()).toHaveLength(0));
    const calls = (await fs.readFile(transport, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    const expected = codex ? { strict: 'read-only', auto: 'workspace-write', turbo: 'agent-full-access' }
      : { strict: 'default', auto: 'auto', turbo: 'bypassPermissions' };
    expect(calls.filter(c => c.method === 'session/prompt' && c.params.mode).map(c => c.params.mode)).toEqual([expected[newChatSafety]]);
  });
}
