import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, expect, it, vi } from 'vitest';
import { validate } from '../../electron/ipc.ts';
import { applyLayoutOp, ensureFolderZones } from '../../shared/layoutOps.ts';
import type { Snapshot } from '../../shared/types.ts';
import { session } from '../../web/src/testSession.ts';
import type { StdioServer } from '../browser/offer.ts';
import { DesignMcpHub } from '../design/hub.ts';
import type { DesignHost } from '../design/tools.ts';
import { isLayout, loadJson, saveJsonAtomic } from '../persist.ts';
import { agentExtras } from './agent.ts';
import { callCanvasTool, codexAgentOptions } from './codex.ts';
import { projectProfile } from './project.ts';
import { CANVAS_TOOLS, type CanvasApi } from './tools.ts';
import { canvasToolsStdio } from './toolsMcp.ts';
import type { BackgroundHost } from './background.ts';

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

function fixture() {
  const folder = '/work/a';
  const snap: Snapshot = {
    generatedAt: 1, demo: true, banners: { claude: null, codex: null },
    layout: ensureFolderZones({ version: 1, zones: [], assignments: {} }, ['a', 'b']),
    sessions: [session({ id: 'claude' }), session({ id: 'codex:x', provider: 'codex', state: 'working' }),
      session({ id: 'acp:y', provider: 'acp', state: 'needs_you', need: 'permission' }),
      session({ id: 'other', cwd: '/work/b', folder: 'b' })],
  };
  const roots = [folder];
  const flags = vi.fn(async args => ({ isError: false, text: JSON.stringify(args) }));
  const mayEdit = vi.fn(async () => true);
  const host: BackgroundHost = {
    snapshot: () => snap, folders: async () => roots, activeProject: (id, dir) => id === 'lead' && dir === folder,
    coordinator: id => id === 'lead', artifactDirectory: id => '/fixture/' + id,
    flags, mayEdit, preview: dir => [{ id: dir === folder ? 'game' : 'private', type: 'web', status: 'running', hasAddress: true, selected: true }],
    applyLayout: vi.fn(op => { snap.layout = applyLayoutOp(snap.layout, validate.layoutOp(op)); }),
  };
  const api = { background: host } as CanvasApi;
  const profile = projectProfile({ folder, connection: 'claude-login' }, {
    sessions: () => snap.sessions, folders: host.folders, isOrchestrator: host.coordinator,
    create: vi.fn(), options: vi.fn(), send: vi.fn(), rename: vi.fn(), attachments: vi.fn(),
  });
  profile.bind!('lead');
  const hub = new DesignMcpHub({ background: () => host } as DesignHost);
  cleanup.push(() => hub.close());
  return { snap, host, folder, profile, api, hub, flags, mayEdit, roots };
}

const names = ['project_status', 'set_project_icon', 'chat_flags', 'set_chat_flags'];
const icon = { id: 'folder:a', icon: 'wizard-hat' };

it('Claude SDK registers scoped tools and persists an icon through IPC validation, layout save and relaunch', async () => {
  const { api, profile, folder, host, snap } = fixture();
  const extra = agentExtras({ cwd: '/agent', api })(folder, profile)!;
  const server = (extra.mcpServers!.canvas as unknown as { instance: { connect(t: unknown): Promise<void> } }).instance;
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'fixture', version: '1' });
  await client.connect(a);
  cleanup.push(() => client.close());
  expect((await client.listTools()).tools.map(t => t.name)).toEqual(expect.arrayContaining(names));
  const call = (name: string, args = {}) => client.callTool({ name, arguments: args });
  const status = JSON.stringify(await call('project_status'));
  expect(status).toContain('game');
  expect(status).not.toMatch(/private|folder:b/);
  const before = structuredClone(snap.layout);
  expect((await call('set_project_icon', icon)).isError).toBeFalsy();
  expect((await call('set_project_icon', icon)).isError).toBeFalsy();
  expect(host.applyLayout).toHaveBeenCalledTimes(1);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-status-'));
  cleanup.push(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'layout.json');
  await saveJsonAtomic(file, snap.layout);
  before.zones[0]!.icon = 'wizard-hat';
  expect(await loadJson(file, { version: 1, zones: [], assignments: {} }, isLayout)).toEqual(before);
});

it('Codex dynamic tools reject invalid, stale, archived, ambiguous and cross-project targets, leaving approvals alone', async () => {
  const { api, profile, folder, host, snap, flags, roots } = fixture();
  const agent = { api, cwd: '/agent', auth: { command: '/fixture', args: [] } };
  const opts = codexAgentOptions(agent, folder, true, profile);
  expect(opts).toMatchObject({ dynamicTools: expect.arrayContaining(names.map(name => expect.objectContaining({ name }))) });
  const call = (tool: string, args: Record<string, string | boolean>) => callCanvasTool(api,
    { tool, arguments: args, threadId: 'lead', namespace: null, callId: 'call', turnId: 'turn' }, null, profile.tools);
  for (const args of [{ ...icon, icon: '../secret' }, { ...icon, id: 'folder:b' }, { ...icon, id: 'removed' }]) {
    expect((await call('set_project_icon', args)).isError).toBe(true);
  }
  expect((await call('set_chat_flags', { id: 'acp:y', attention: false })).isError).toBe(false);
  expect(snap.sessions[2]!.need).toBe('permission');
  snap.layout.archivedChats = { 'codex:x': 'Archived' };
  for (const id of ['missing', 'codex:x', 'other']) expect((await call('set_chat_flags', { id, pinned: true })).isError).toBe(true);
  expect((await call('set_chat_flags', { id: 'claude', pinned: true, level: 'turbo' })).isError).toBe(true);
  snap.sessions.push(session({ id: 'impostor', cwd: '/another/a' }));
  expect((await call('set_project_icon', icon)).isError).toBe(true);
  expect(host.applyLayout).not.toHaveBeenCalled();
  const global = CANVAS_TOOLS.find(t => t.name === 'set_project_icon')!;
  expect((await global.handler(api, { ...icon, id: 'folder:b' })).isError).toBe(false);
  roots.length = 0;
  expect((await call('set_chat_flags', { id: 'claude', pinned: true })).isError).toBe(true);
  profile.bind!('replaced');
  expect((await call('project_status', {})).isError).toBe(true);
  expect(flags).toHaveBeenCalledTimes(1);
});

// Use the actual socket protocol, without starting a provider process.
async function connect(server: StdioServer) {
  const socket = net.connect(server.args[1]!);
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
  cleanup.push(() => { socket.destroy(); server.release(); });
  let id = 0;
  const request = async (method: string, params = {}) => {
    socket.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    return JSON.parse((await lines.next()).value!).result;
  };
  await request('initialize');
  expect((await request('tools/list')).tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(names));
  return (name: string, args = {}) => request('tools/call', { name, arguments: args });
}

it('ACP coordinator socket serves only project-scoped commands, with no UI or generic executor', async () => {
  const { profile, api, flags } = fixture();
  const call = await connect(canvasToolsStdio(profile.tools, api));
  expect((await call('set_chat_flags', { id: 'codex:x', pinned: true })).isError).toBe(false);
  expect(flags).toHaveBeenCalledWith(expect.objectContaining({ id: 'codex:x', pinned: true }));
  for (const name of ['open_panel', 'execute', 'artifact_directory']) expect((await call(name)).isError).toBe(true);
  expect((await call('chat_flags', { id: 'other' })).isError).toBe(true);
});

it.each(['codex', 'acp'] as const)('%s worker socket binds chat identity and rejects sibling writes, paths and changed roots', async provider => {
  const { hub, folder, flags, roots, mayEdit, host } = fixture();
  const id = provider === 'codex' ? 'x' : 'y';
  const call = await connect(hub.stdio({ provider, cwd: folder, id: () => id }));
  expect((await call('set_chat_flags', { pinned: true })).isError).toBe(false);
  expect(flags).toHaveBeenCalledWith(expect.objectContaining({ id: provider + ':' + id, pinned: true }));
  expect((await call('set_chat_flags', { id: 'claude', pinned: true })).isError).toBe(true);
  expect((await call('artifact_directory', { path: '../' })).isError).toBe(true);
  expect(JSON.stringify(await call('artifact_directory'))).toContain('/fixture/' + provider + ':' + id);
  mayEdit.mockResolvedValueOnce(false);
  expect((await call('set_project_icon', icon)).isError).toBe(true);
  mayEdit.mockImplementationOnce(async () => { roots.length = 0; return true; });
  expect((await call('set_project_icon', icon)).isError).toBe(true);
  expect(host.applyLayout).not.toHaveBeenCalled();
});

it('Claude worker registration rejects a late approval for a replaced chat', async () => {
  const { hub, folder, flags, mayEdit, snap } = fixture();
  const server = hub.claude({ provider: 'claude', cwd: folder, id: () => 'claude' });
  expect(server.tools.map(t => t.name)).toEqual(expect.arrayContaining(names));
  mayEdit.mockImplementationOnce(async () => { snap.sessions[0]!.startedAt++; return true; });
  const result = await server.tools.find(t => t.name === 'set_chat_flags')!.handler({ attention: true });
  expect(result.isError).toBe(true);
  expect(flags).not.toHaveBeenCalled();
});

it('finds a project preview from a nested worktree without treating an old checkout as a live chat grant', async () => {
  const { api, profile, snap } = fixture();
  snap.sessions = [session({ id: 'old', cwd: '/work/a/.claude/worktrees/done' })];
  const call = (name: string, args = {}) => profile.tools.find(t => t.name === name)!.handler(api, args);
  const status = JSON.parse((await call('project_status')).text);
  expect(status.zones).toMatchObject([{ id: 'folder:a', previews: [{ id: 'game' }] }]);
  expect((await call('chat_flags', { id: 'old' })).isError).toBe(true);
  snap.layout.zones[0]!.path = '/work/a';
  snap.sessions.push(session({ id: 'other', cwd: '/different/a' }));
  expect(JSON.parse((await call('project_status')).text)).toMatchObject({ zones: [], scope: expect.stringContaining('discover_projects') });
  expect((await call('set_project_icon', icon)).isError).toBe(true);
});
