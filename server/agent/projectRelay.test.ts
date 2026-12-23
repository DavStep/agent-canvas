import { afterEach, expect, it, vi } from 'vitest';
import net from 'node:net';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { DesignMcpHub } from '../design/hub.ts';
import type { DesignHost } from '../design/tools.ts';
import { canvasToolsStdio } from './toolsMcp.ts';
import { projectProfile, type ProjectActions } from './project.ts';
import { ProjectRelay, type RelayHost } from './projectRelay.ts';
import { relayDirectory } from './background.ts';
import { WorkerResults } from './workerResults.ts';
import type { CanvasApi } from './tools.ts';
import { RunStore } from '../runs/store.ts';
import { RunScheduler } from '../runs/scheduler.ts';
import { ChatNotes } from '../chatNotes.ts';
import { session } from '../../web/src/testSession.ts';
import { submissionKey } from '../../shared/operations.ts';
import type { ChatItem, ChatState } from '../../shared/chat.ts';
import { projectAssetSearch } from './projectAssets.ts';
import { execFileSync } from 'node:child_process';
import { canvasAgentProfile } from './agent.ts';
import { codexItem } from '../engines/codex/map.ts';
import { CodexEngine } from '../engines/codex/engine.ts';
import { FakeAppServer, THREAD_ID, TURN_ID } from '../engines/codex/fakeAppServer.ts';
import { SIGNED_OUT_BANNER } from '../../shared/banners.ts';
import { verifyStartLogin } from '../../electron/accounts.ts';
import { workerProfiles } from '../../electron/workerProfiles.ts';
import { modelOptions } from '../../electron/modelOptions.ts';
import { SettingsFile } from '../settingsFile.ts';
import { callCanvasTool } from './codex.ts';

const clean: (() => unknown)[] = [];
afterEach(async () => { for (const f of clean.splice(0).reverse()) await f(); vi.useRealTimers(); });

// Both MCP sockets and the scheduler are real. Project registry, owner decisions and provider turns are fixtures.
function client(server: { args: string[]; release(): void }) {
  clean.push(() => server.release());
  return async (name: string, args: object = {}) => {
    const socket = net.connect(server.args[1]!);
    try {
      socket.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: name === 'list' ? 'tools/list' : 'tools/call', params: { name, arguments: args } }) + '\n');
      let buffer = '';
      for await (const chunk of socket) {
        buffer += chunk.toString();
        if (!buffer.includes('\n')) continue;
        const r = JSON.parse(buffer).result;
        if (name === 'list') return r.tools.map((tool: { name: string }) => tool.name);
        const text = r.content[0].text;
        if (r.isError) throw new Error(text);
        try { return JSON.parse(text); } catch { return text; }
      }
      throw new Error('Lost MCP connection');
    } finally { socket.destroy(); }
  };
}

const display = 'Garden Studio · Other Garden';
async function fixture(provider: 'acp' | 'codex' = 'acp', targetId = 'named-target', originId = 'requester') {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'relay-')));
  clean.push(() => fs.rm(dir, { recursive: true, force: true }));
  const a = path.join(dir, 'First'), b = path.join(dir, 'Other-Garden');
  await fs.mkdir(a); await fs.mkdir(b);
  const origin = provider + ':' + originId, target = provider + ':' + targetId;
  const projects: Record<string, string> = { [a]: 'codex:source', [b]: target };
  const journal = path.join(dir, 'relay.json'), runs = path.join(dir, 'runs.json');
  const store = await RunStore.load(runs);
  const notes = await ChatNotes.load(path.join(dir, 'notes.json'));
  const approve = vi.fn<RelayHost['approve']>().mockResolvedValue('allow');
  const stop = vi.fn<RelayHost['stop']>().mockResolvedValue(undefined);
  const post = vi.fn<RelayHost['post']>(async (card, id, text) => {
    await notes.add(card, text, 'info', { key: 'project-' + id }).saved;
  });
  const results = await WorkerResults.open(null, { read: async () => { throw new Error('Unexpected read'); },
    post: (card, _worker, attempt, outcome) => relay.workerResult(card, attempt, outcome) });
  const sessions = [session({ id: origin, cwd: a }), session({ id: 'codex:local-worker', cwd: b })];
  const zones = [{ id: 'b', kind: 'folder' as const, path: b, name: display, folder: 'Other-Garden', x: 0, y: 0, hueIndex: 0 }];
  const directory = relayDirectory({
    coordinator: id => Object.values(projects).includes(id) || ['acp:global', 'codex:other'].includes(id),
    folders: async cwd => [cwd], activeProject: (id, folder) => projects[folder] === id,
  }, () => ({ sessions, layout: { version: 1, assignments: {}, zones } }),
  { projectChats: () => projects, role: id => Object.values(projects).includes(id) });
  const host: RelayHost = { store, ...directory, approve, post, stop,
    working: (id, key) => results.assignments().some(a => a.worker === id && a.working && a.id === key),
    worker: key => results.worker(key), outcome: key => results.outcome(key) };
  const relay = await ProjectRelay.open(journal, host);
  clean.push(() => relay.close());
  const api = { background: { relay } } as CanvasApi;
  const design = new DesignMcpHub({ background: () => api.background, root: async () => a,
    findAssets: projectAssetSearch(() => [a, b], approve) } as unknown as DesignHost);
  clean.push(() => design.close());
  const worker = client(design.stdio({ provider, cwd: a, id: () => originId }));
  const delegated = client(design.stdio({ provider: 'codex', cwd: b, id: () => 'local-worker' }));
  const create = vi.fn<ProjectActions['create']>().mockResolvedValue('codex:local-worker');
  const profile = projectProfile({ folder: b, connection: provider === 'codex' ? 'codex-login' : 'claude-login' }, {
    relay: () => api.background?.relay, deliver: results.deliver, create, attachments: async () => [],
    folders: async () => [b], sessions: () => [], isOrchestrator: () => false,
    options: vi.fn(), send: vi.fn(), rename: vi.fn(),
  });
  profile.bind!(target);
  const recipient = client(canvasToolsStdio(profile.tools, api));
  const card = session({ id: target, provider, cwd: b, state: 'working' });
  const calls: string[] = [];
  const send = vi.fn(async (id: string, text: string) => {
    expect(id).toBe(target);
    profile.beginMessage!(text, false);
    calls.push(text);
  });
  const scheduler = new RunScheduler({ store, sessions: () => [card], launch: run =>
    relay.launch(run, async (id, text, guard) => { guard('idle'); await send(id, text); }) });
  clean.push(() => scheduler.stop());
  const wake = () => { card.state = 'idle'; scheduler.tick(); };
  const ready = async () => {
    wake();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await store.flush();
  };
  const idle = () => relay.idle(target, { turn: 'idle', items: [{ kind: 'user', text: calls[0]! }] } as ChatState);
  return { a, b, design, sessions, worker, delegated, recipient, origin, target, host, relay, approve, post, stop, notes, projects, wake, ready, idle, calls, store,
    api, create, results, journal, runs, scheduler, send, profile, zones };
}

const ask = { project: 'Other Garden', question: 'Which version?' };
it('uses zero model calls for approved names and one target turn for a queued question, including duplicate requests', async () => {
  const f = await fixture();
  execFileSync('/usr/bin/git', ['init', '-q'], { cwd: f.b });
  await fs.writeFile(path.join(f.b, 'garden.svg'), 'secret bytes');
  execFileSync('/usr/bin/git', ['add', 'garden.svg'], { cwd: f.b });
  expect(await f.worker('discover_projects', { query: 'garden' })).toEqual(['Other-Garden']);
  expect(await f.worker('find_project_assets', { project: ask.project, query: 'garden' })).toMatchObject({ paths: ['garden.svg'] });
  expect(f.calls).toHaveLength(0);
  const [first, second] = await Promise.all([f.worker('ask_project', ask), f.worker('ask_project', ask)]);
  expect(first).toEqual(second);
  expect(first.status).toBe('queued');
  expect(f.store.runs()).toHaveLength(1);
  const run = f.store.runs()[0]!;
  expect(run.prompt).not.toContain(ask.question);
  expect(() => f.store.apply({ type: 'editRun', id: run.id, prompt: 'Change request' }, 'owner')).toThrow();
  expect(() => f.store.message({ action: 'steer', id: run.id, session: f.target, version: 0 })).toThrow();
  expect(f.calls).toHaveLength(0);
  await f.ready();
  expect(submissionKey(f.calls[0]!)).toBe(first.id);
  expect(f.calls[0]).not.toContain(f.origin);
  await expect(f.recipient('create_chat', { prompt: 'Do something' })).rejects.toThrow('Outside');
  await expect(f.recipient('ask_project', { project: 'First', question: 'Relay again' })).rejects.toThrow();
  await expect(f.worker('reply_to_project', { id: first.id, outcome: 'refused' })).rejects.toThrow();
  await f.recipient('reply_to_project', { id: first.id, outcome: 'answer', text: 'Version 2' });
  f.idle();
  await expect(f.recipient('reply_to_project', { id: first.id, outcome: 'refused' })).rejects.toThrow();
  expect(f.notes.of(f.origin)).toHaveLength(1);
  expect(f.notes.of(f.origin)[0]?.text).toContain('Version 2');
  expect(f.notes.of('codex:source')).toEqual([]);
  expect(f.approve.mock.calls.map(c => c[0])).toEqual([f.origin, f.origin, f.origin, f.target]);
  expect(f.calls.length + f.create.mock.calls.length).toBe(1);
});

it('delegates one exact task through the target worker contract and returns only its correlated outcome', async () => {
  const f = await fixture();
  const task = 'Run the local validation';
  const { id } = await f.worker('request_project_work', { project: ask.project, task });
  await f.ready();
  const args = { prompt: task, title: 'Validation', provider: 'codex', safety: 'strict' };
  await expect(f.recipient('create_chat', { ...args, folder: f.a })).rejects.toThrow();
  await f.recipient('create_chat', args);
  await expect(f.recipient('create_chat', args)).rejects.toThrow();
  f.idle();
  const request = f.create.mock.calls[0]![0];
  expect(request).toMatchObject({ cwd: f.b, safety: 'strict' });
  expect(submissionKey(request.text)).toBe('relay-' + id);
  expect(f.notes.of(f.origin)).toEqual([]);
  const items: ChatItem[] = [{ kind: 'user', id: 'u', text: request.text, at: 1, images: [] }];
  f.results.update('codex:local-worker', { op: 'meta', patch: { turn: 'running' } }, {
    turn: 'running', items,
  } as ChatState, false);
  await expect(f.worker('offer_project_result', { text: 'Forged' })).rejects.toThrow();
  expect(await f.delegated('offer_project_result', { text: 'Passed 4 checks' })).toEqual({ status: 'accepted' });
  expect(f.notes.of(f.origin)).toEqual([]);
  f.results.update('codex:local-worker', { op: 'meta', patch: { turn: 'idle' } }, {
    turn: 'idle', items: [{ kind: 'user', id: 'u', text: request.text, at: 1, images: [] },
      { kind: 'assistant', id: 'a', at: 2, text: 'private provider answer', streaming: false }],
  } as ChatState, false);
  await f.results.flush();
  expect(f.notes.of(f.origin)[0]?.text).toContain('completed');
  expect(f.notes.of(f.origin)[0]?.text).toContain('Passed 4 checks');
  expect(f.notes.of(f.origin)[0]?.text).not.toContain('private');
  expect(f.calls.length + f.create.mock.calls.length).toBe(2);
  expect(await f.worker('project_request_status', { id })).toMatchObject({ status: 'completed' });
});

it('rejects ambiguous or spoofed routes, owner denial, refusal and unauthorized status', async () => {
  const f = await fixture();
  f.projects['/duplicate/other_garden'] = 'another';
  await expect(f.worker('ask_project', ask)).rejects.toThrow('unique');
  delete f.projects['/duplicate/other_garden'];
  await expect(f.worker('ask_project', { ...ask, origin: 'forged' })).rejects.toThrow();
  f.approve.mockResolvedValueOnce('deny');
  expect(await f.worker('ask_project', ask)).toMatchObject({ status: 'denied', detail: expect.stringContaining('Nothing was queued') });
  expect(f.store.runs()).toHaveLength(0);
  const { id } = await f.worker('ask_project', ask);
  await expect(f.recipient('project_request_status', { id })).rejects.toThrow();
  await f.ready();
  await f.recipient('reply_to_project', { id, outcome: 'refused' });
  expect(f.notes.of(f.origin)[0]?.text).toContain('refused');
  expect(f.notes.of(f.origin)[0]?.text).toContain('Review the scope');
});

it('cancels while busy without interrupting the target and restores queued requests after restart', async () => {
  const f = await fixture();
  const { id } = await f.worker('ask_project', ask);
  await f.worker('cancel_project_request', { id });
  expect(f.stop).not.toHaveBeenCalled();
  expect(f.store.runs()).toHaveLength(0);
  const fresh = await f.worker('ask_project', ask);
  await f.scheduler.stop(); await f.relay.close();
  const store = await RunStore.load(f.runs);
  const relay = await ProjectRelay.open(f.journal, { ...f.host, store });
  clean.push(() => relay.close());
  await relay.launch(store.runs()[0]!, async (_, text) => expect(submissionKey(text)).toBe(fresh.id));
  await relay.close();
  const recovered = await ProjectRelay.open(f.journal, { ...f.host, store });
  clean.push(() => recovered.close());
  expect(f.post.mock.calls.map(c => c[1])).toEqual([id, fresh.id]);
});

it('keeps global named profile and Codex calls bound to their exact thread', async () => {
  const f = await fixture();
  const profile = canvasAgentProfile({}, 'claude-login');
  profile.bind!('acp:global');
  const global = client(canvasToolsStdio(profile.tools, f.api));
  const common = ['discover_projects', 'ask_project', 'request_project_work', 'project_request_status', 'cancel_project_request'];
  const [worker, target, canvas] = await Promise.all([f.worker('list'), f.recipient('list'), global('list')]);
  for (const list of [worker, target, canvas]) expect(list).toEqual(expect.arrayContaining(common));
  expect(worker).toContain('offer_project_result');
  expect(worker).not.toContain('reply_to_project');
  expect(target).toContain('reply_to_project');
  expect(target).not.toContain('offer_project_result');
  expect(canvas).not.toContain('reply_to_project');
  const { id } = await global('ask_project', ask);
  const other = await callCanvasTool({ ...f.api, canvasThread: () => 'codex:other' },
    { namespace: null, threadId: 'other', turnId: 'turn', callId: 'call', tool: 'cancel_project_request', arguments: { id } }, null);
  expect(other.isError).toBe(true);
  await global('cancel_project_request', { id });
  expect(f.notes.of('acp:global')[0]?.text).toContain('cancelled');
});

it('requires an active source orchestrator and fails closed if either binding changes while queued', async () => {
  const f = await fixture();
  delete f.projects[f.a];
  await expect(f.worker('ask_project', ask)).rejects.toThrow('active orchestrator');
  f.projects[f.a] = 'codex:source';
  await f.worker('ask_project', ask);
  f.projects[f.b] = 'acp:replacement';
  f.wake();
  await vi.waitFor(() => expect(f.notes.of(f.origin)[0]?.text).toContain('failed'));
  expect(f.send).not.toHaveBeenCalled();
  f.sessions[0]!.cwd = f.b;
  await expect(f.worker('ask_project', ask)).rejects.toThrow('active');
});

it('keeps denied text private and retries a lost note acknowledgement with one stable id', async () => {
  const f = await fixture();
  const { id } = await f.worker('ask_project', ask);
  await f.ready();
  f.approve.mockResolvedValueOnce('deny');
  f.post.mockImplementationOnce(async (card, receipt, text) => {
    await f.notes.add(card, text, 'warn', { key: 'project-' + receipt }).saved;
    throw new Error('lost acknowledgement');
  });
  await f.recipient('reply_to_project', { id, outcome: 'answer', text: 'Sensitive answer' });
  expect(f.post).toHaveBeenCalledTimes(2);
  expect(f.notes.of(f.origin)).toHaveLength(1);
  expect(f.notes.of(f.origin)[0]?.text).toContain('denied');
  expect(f.notes.of(f.origin)[0]?.text).toContain('Reply sharing was not approved');
  expect(JSON.stringify(await f.worker('project_request_status', { id }))).not.toContain('Sensitive');
  expect(await fs.readFile(f.journal, 'utf8')).not.toContain('Sensitive');
});

it('cancels an active request by marker and ignores late answers', async () => {
  const f = await fixture();
  const { id } = await f.worker('ask_project', ask);
  await f.ready();
  await f.worker('cancel_project_request', { id });
  expect(f.stop).toHaveBeenCalledExactlyOnceWith(f.target, id);
  await expect(f.recipient('reply_to_project', { id, outcome: 'answer', text: 'Late' })).rejects.toThrow();
  expect(f.notes.of(f.origin)).toHaveLength(1);
});

it('expires a busy request without a model or a stop, even across a restart', async () => {
  const f = await fixture();
  await f.worker('ask_project', ask);
  await f.scheduler.stop();
  await f.relay.close();
  const time = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 601000);
  try {
    const relay = await ProjectRelay.open(f.journal, f.host);
    await relay.close();
    expect(f.notes.of(f.origin)[0]?.text).toContain('expired');
    expect(f.stop).not.toHaveBeenCalled();
    expect(f.calls).toHaveLength(0);
  } finally { time.mockRestore(); }
});

it('returns one failure for an offline provider without exposing provider errors', async () => {
  const f = await fixture();
  f.send.mockRejectedValueOnce(new Error('private provider diagnostic'));
  await f.worker('ask_project', ask);
  f.wake();
  await vi.waitFor(() => expect(f.notes.of(f.origin)).toHaveLength(1));
  expect(f.notes.of(f.origin)[0]?.text).toContain('failed');
  expect(f.notes.of(f.origin)[0]?.text).toContain('Delivery failed');
  expect(f.notes.of(f.origin)[0]?.text).not.toContain('diagnostic');
});

it('fails unanswered questions when the target turn ends and releases the tool restriction', async () => {
  const f = await fixture();
  await f.worker('ask_project', ask);
  await f.ready();
  f.idle();
  await vi.waitFor(() => expect(f.notes.of(f.origin)[0]?.text).toContain('failed'));
  expect(await f.recipient('discover_projects', { query: 'First' })).toEqual(['First']);
});

it('withdraws the exact assignment even when the provider allocates its worker id late', async () => {
  const f = await fixture();
  const task = 'Check the output';
  const { id } = await f.worker('request_project_work', { project: ask.project, task });
  await f.ready();
  let allocate!: (id: string) => void;
  f.create.mockImplementationOnce(() => new Promise<string>(resolve => { allocate = resolve; }));
  const creating = f.recipient('create_chat', { title: 'Check', provider: 'codex', prompt: task });
  await vi.waitFor(() => expect(f.create).toHaveBeenCalledOnce());
  await f.worker('cancel_project_request', { id });
  allocate('codex:local-worker');
  await creating;
  expect(f.stop.mock.calls).toEqual([[f.target, id], ['codex:local-worker', 'relay-' + id]]);
  await f.relay.workerResult(f.target, 'relay-' + id, 'finished');
  expect(f.notes.of(f.origin)).toHaveLength(1);
  expect(f.notes.of(f.origin)[0]?.text).toContain('cancelled');
});

it('does not release a reply to a reassigned worker after a transient note failure', async () => {
  const f = await fixture();
  const { id } = await f.worker('ask_project', ask);
  await f.ready();
  f.post.mockImplementationOnce(async () => {
    f.sessions[0]!.cwd = f.b;
    throw new Error('temporary write failure');
  });
  await f.recipient('reply_to_project', { id, outcome: 'answer', text: 'Reviewed for First only' });
  expect(f.notes.of(f.origin)).toEqual([]);
  expect(f.post).toHaveBeenCalledTimes(1);
});

it('does not reuse a pending receipt from a different source checkout', async () => {
  const f = await fixture();
  const first = await f.worker('ask_project', ask);
  const other = path.join(f.a, 'third');
  f.projects[other] = 'third-lead';
  f.sessions[0]!.cwd = other;
  const changed = { kind: 'worker' as const, id: f.origin, folder: other };
  await expect(f.relay.call(changed, 'project_request_status', { id: first.id })).rejects.toThrow();
  await expect(f.relay.call(changed, 'ask_project', ask)).rejects.toThrow();
});

it('waits for worker discovery on restart before replaying an unacknowledged note', async () => {
  const f = await fixture();
  const { id } = await f.worker('ask_project', ask);
  await f.ready();
  await f.recipient('reply_to_project', { id, outcome: 'answer', text: 'Approved value' });
  await f.scheduler.stop();
  await f.relay.close();
  const rows = JSON.parse(await fs.readFile(f.journal, 'utf8'));
  rows[0].posted = false;
  await fs.writeFile(f.journal, JSON.stringify(rows));
  const source = f.sessions.shift()!;
  const discovered = vi.fn(async () => { f.sessions.push(source); });
  const restored = await ProjectRelay.open(f.journal, { ...f.host, discovered });
  await restored.close();
  expect(discovered).toHaveBeenCalledOnce();
  expect(f.post).toHaveBeenCalledTimes(2);
  expect(f.notes.of(f.origin)).toHaveLength(1);
  expect(f.notes.of(f.origin)[0]?.text).toContain('Approved value');
});

it('does not share an in-flight approval across a primary switch', async () => {
  const f = await fixture();
  let release!: () => void;
  f.approve.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve('deny'); }));
  const original = f.worker('ask_project', ask);
  await vi.waitFor(() => expect(f.approve).toHaveBeenCalledOnce());
  f.projects[f.b] = 'new-target';
  const retry = f.relay.call({ kind: 'worker', id: f.origin, folder: f.a }, 'ask_project', ask);
  release();
  await expect(retry).rejects.toThrow('awaiting approval');
  expect(await original).toMatchObject({ status: 'denied', detail: expect.stringContaining('Nothing was queued') });
  expect(f.store.runs()).toEqual([]);
});

it('withholds reply data if the primary changes before redelivery', async () => {
  const f = await fixture();
  const { id } = await f.worker('ask_project', ask);
  await f.ready();
  f.post.mockImplementationOnce(async () => {
    f.projects[f.b] = 'new-target';
    throw new Error('temporary write failure');
  });
  await f.recipient('reply_to_project', { id, outcome: 'answer', text: 'Old route only' });
  expect(f.notes.of(f.origin)).toHaveLength(1);
  expect(f.notes.of(f.origin)[0]?.text).toContain('failed');
  expect(await f.worker('project_request_status', { id })).not.toHaveProperty('data');
  expect(await fs.readFile(f.journal, 'utf8')).not.toContain('Old route only');
});

const work = { project: display, task: 'Validate the sample in a disposable workspace. Preserve existing files.' };
const pick = { title: 'Validate sample', provider: 'codex', model: 'fixture', effort: 'high' };

it('resolves a unique active display alias and checks ambiguity again after consent', async () => {
  const f = await fixture('codex');
  await expect(f.worker('request_project_work', { ...work, task: 'x'.repeat(832) })).rejects.toThrow('750');
  expect(f.approve).not.toHaveBeenCalled();
  expect(await f.worker('discover_projects', { query: 'Garden Studio' })).toEqual(['Other-Garden']);
  f.approve.mockImplementationOnce(async () => {
    const path = f.a + '-third';
    f.projects[path] = 'third';
    f.zones.push({ ...f.zones[0]!, id: 'third', path });
    return 'allow';
  });
  await expect(f.worker('request_project_work', work)).rejects.toThrow('Route changed');
  await expect(f.worker('request_project_work', work)).rejects.toThrow('Ambiguous');
  expect(f.store.runs()).toHaveLength(0);
  expect(f.approve).toHaveBeenCalledTimes(2);
});

it('routes an older Codex dynamic create with the exact prompt and drops ordinary brief additions', async () => {
  const f = await fixture('codex');
  const { id } = await f.worker('request_project_work', work);
  await f.ready();
  expect(f.calls[0]).toContain('project-task:' + id);
  expect(f.calls[0]).toContain(JSON.stringify(work.task));
  const dynamic = (tool: string, args: Record<string, string>) => callCanvasTool(f.api, {
    namespace: null, threadId: 'named-target', turnId: 'turn', callId: 'call', tool, arguments: args,
  }, null, f.profile.tools);
  expect((await dynamic('set_plan', {})).isError).toBe(true);
  expect((await dynamic('project_chats', {})).isError).toBe(true);
  const args = { ...pick, prompt: work.task, kind: 'task', summary: 'Private unapproved addition' };
  expect((await dynamic('create_chat', args)).isError).toBe(false);
  expect((await dynamic('create_chat', args)).isError).toBe(true);
  expect(f.create).toHaveBeenCalledOnce();
  const request = f.create.mock.calls[0]![0];
  expect(request.cwd).toBe(f.b);
  expect(request.text).toContain(work.task);
  expect(request.text).not.toContain(args.summary);
  expect(submissionKey(request.text)).toBe('relay-' + id);
  expect(f.approve).toHaveBeenCalledOnce();
});

it('binds the reference to one active task through concurrent dispatch, idle and two restarts', async () => {
  const f = await fixture();
  let operation = 'original';
  f.host.operation = () => operation;
  const first = await f.worker('request_project_work', work);
  expect(await f.worker('request_project_work', { ...work, project: ask.project })).toEqual(first);
  const args = { ...pick, prompt: 'project-task:' + first.id, safety: 'strict' };
  const launch = () => f.recipient('create_chat', args);
  await expect(launch()).rejects.toThrow('No active task');
  await f.ready();
  for (const extra of [{ folder: f.a }, { after: [] }, { mode: 'full-access' }, { attachments: [] }, { kind: 'infra' }])
    await expect(f.recipient('create_chat', { ...args, ...extra })).rejects.toThrow('extra options');
  const results = await Promise.allSettled([launch(), launch()]);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(f.create.mock.calls[0]![0]).toMatchObject({ cwd: f.b, safety: 'strict', text: expect.stringContaining(work.task) });
  f.idle();
  await expect(launch()).rejects.toThrow('No active task');
  await f.scheduler.stop();
  await f.relay.close();
  const host = { ...f.host, store: await RunStore.load(f.runs), outcome: () => 'pending' as const };
  const recovered = await ProjectRelay.open(f.journal, host);
  f.api.background!.relay = recovered;
  await expect(launch()).rejects.toThrow('No active task');
  expect((await f.worker('request_project_work', work)).id).toBe(first.id);
  await recovered.workerResult(f.target, 'relay-' + first.id, 'finished');
  await recovered.close();
  const again = await ProjectRelay.open(f.journal, host);
  f.api.background!.relay = again;
  clean.push(() => again.close());
  await again.workerResult(f.target, 'relay-' + first.id, 'finished');
  expect(await f.worker('request_project_work', work)).toMatchObject({ id: first.id, status: 'completed' });
  await expect(launch()).rejects.toThrow('No active task');
  expect(f.approve).toHaveBeenCalledOnce();
  expect(f.create).toHaveBeenCalledOnce();
  expect(f.post).toHaveBeenCalledOnce();
  expect(f.notes.of(f.origin)[0]?.text).toContain('completed');
  f.approve.mockResolvedValue('deny');
  const fresh = async (args = work) => expect(await f.worker('request_project_work', args)).toMatchObject({ status: 'denied' });
  await fresh({ ...work, task: work.task + ' Again.' });
  operation = 'different';
  await fresh();
  operation = 'original';
  f.projects[f.b] = 'acp:replacement';
  await fresh();
  f.projects[f.b] = f.target;
  f.projects[f.a] = 'acp:new-source';
  await fresh();
  f.projects[f.a] = 'codex:source';
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3600001);
  try { await fresh(); } finally { now.mockRestore(); }
  expect(f.approve).toHaveBeenCalledTimes(6);
  expect(f.create).toHaveBeenCalledOnce();
});

it('explains a rejected prompt and a provider-blocked reply without assuming an owner refusal', async () => {
  const f = await fixture('codex');
  const { id } = await f.worker('request_project_work', work);
  await f.ready();
  for (const prompt of [work.task + ' Extra instruction', 'project-task:wrong'])
    await expect(f.recipient('create_chat', { ...pick, prompt })).rejects.toThrow('mismatched prompt');
  // Rejected before MCP dispatch. Only the provider's mapped tool result reaches idle.
  const denied = codexItem({
    type: 'mcpToolCall', id: 'tool', server: 'canvas_deadbeef', tool: 'reply_to_project', status: 'failed',
    arguments: { id, outcome: 'failed', text: 'Private reply' }, readOnlyHint: false, result: null,
    error: { message: 'MCP tool call requires approval, but approval policy is never' },
    durationMs: 0, appContext: null, pluginId: null, environmentId: null, mcpAppUi: null,
  }, 1, 'tool');
  f.relay.idle(f.target, { turn: 'idle', items: [denied!] } as ChatState);
  await f.relay.close();
  const status = await f.worker('project_request_status', { id });
  expect(status.detail).toMatch(/mismatched prompt.*provider blocked.*owner before retrying/);
  expect(f.notes.of(f.origin)[0]?.text).toContain(status.detail);
  expect(f.notes.of(f.origin)[0]?.text).not.toMatch(/Extra instruction|Private reply/);
  expect(f.create).not.toHaveBeenCalled();
  expect(f.approve).toHaveBeenCalledOnce();
});

it('reports a failed launch once without sharing provider details or allowing a replacement reply', async () => {
  const f = await fixture();
  const { id } = await f.worker('request_project_work', work);
  await f.ready();
  f.create.mockRejectedValueOnce(new Error('private provider diagnostic'));
  const launch = () => f.recipient('create_chat', { ...pick, prompt: 'project-task:' + id });
  await expect(launch()).rejects.toThrow();
  await expect(launch()).rejects.toThrow();
  await expect(f.recipient('reply_to_project', { id, outcome: 'failed', text: 'Unapproved' })).rejects.toThrow();
  f.idle();
  expect(f.create).toHaveBeenCalledOnce();
  expect(f.post).toHaveBeenCalledOnce();
  const note = f.notes.of(f.origin)[0]!.text;
  expect(note).toContain('Worker launch could not be confirmed');
  expect(note).not.toMatch(/private|Unapproved/);
});

it('keeps an exact legacy retry out of ordinary worker creation while its delegation survives a restart', async () => {
  const f = await fixture('codex');
  const { id } = await f.worker('request_project_work', work);
  await f.ready();
  const args = { ...pick, kind: 'task', summary: 'Generated summary', prompt: work.task };
  await f.recipient('create_chat', args);
  f.idle();
  await f.scheduler.stop();
  await f.results.flush();
  await f.relay.close();

  const restored = await ProjectRelay.open(f.journal, { ...f.host, store: await RunStore.load(f.runs) });
  f.api.background!.relay = restored;
  clean.push(() => restored.close());
  expect(await f.worker('project_request_status', { id })).toMatchObject({ status: 'delegated' });
  await expect(f.recipient('create_chat', args)).rejects.toThrow('already delegated');
  expect(f.create).toHaveBeenCalledOnce();
  expect(f.approve).toHaveBeenCalledOnce();
  await f.recipient('create_chat', { ...pick, prompt: 'Separate local task' });
  expect(f.create).toHaveBeenCalledTimes(2);
  expect(f.notes.of(f.origin)).toHaveLength(0);
});

// Production Codex profile and generated socket. Only RPC, owner decisions and
// project data are fixtures. The old thread has no dynamic project tools.
async function coordinator(f: Awaited<ReturnType<typeof fixture>>, configured: 'on-request' | 'never', enforced = configured, options: ProjectActions['options'] = vi.fn()) {
  const fake = new FakeAppServer();
  fake.thread.cwd = f.a;
  fake.config = { sandbox_mode: 'danger-full-access', approval_policy: configured };
  Object.assign(fake.config, { mcp_servers: { untrusted: { command: '/unused' } } });
  const resume = fake.handlers['thread/resume']!;
  fake.handlers['thread/resume'] = (p, server) => ({ ...resume(p, server) as object, approvalPolicy: enforced });
  const card = f.projects[f.a] = 'codex:' + THREAD_ID;
  Object.assign(f.api.background!, {
    activeProject: (id: string, folder: string) => f.projects[folder] === id,
    snapshot: () => ({ layout: { archivedChats: {} } }),
  });
  const profile = projectProfile({ folder: f.a, id: card, connection: 'codex-login' }, {
    relay: () => f.api.background!.relay, findAssets: projectAssetSearch(() => [f.a, f.b], f.approve),
    sessions: () => [], folders: async () => [f.a], isOrchestrator: () => false,
    create: vi.fn(), options, send: vi.fn(), rename: vi.fn(), attachments: vi.fn(),
  });
  const engine = new CodexEngine({
    codexPath: '/fake/codex', spawn: fake.spawn, home: f.a,
    agent: { cwd: f.a + '/coordinator', api: f.api, auth: { command: '/unused', args: [] }, projectFor: () => profile },
  });
  clean.push(() => engine.stop());
  f.approve.mockImplementation((id, question) => id === card ? engine.askOwner(THREAD_ID, question) : Promise.resolve('allow'));
  const cards = () => engine.permissionState(THREAD_ID)?.items.filter((i): i is Extract<ChatItem, {kind:'approval'}> =>
    i.kind === 'approval' && i.status === 'pending') ?? [];
  async function answer(decision: 'allow' | 'deny', title: string) {
    await vi.waitFor(() => expect(cards().map(c => c.title)).toEqual([title]));
    const item = cards()[0]!;
    expect(item.alwaysLabel).toBeNull();
    await engine.answerApproval(THREAD_ID, item.id, decision);
  }
  const open = async () => {
    await engine.open(THREAD_ID, () => {});
    await engine.setMode(THREAD_ID, 'full-access'); // saved picker replay
    await engine.send(THREAD_ID, 'Fixture question', []);
    const params = fake.requests('thread/resume')[0];
    expect(params).toMatchObject({ sandbox: 'read-only', approvalPolicy: configured,
      config: { 'features.shell_tool': false, 'mcp_servers.untrusted.enabled': false } });
    const turn = fake.requests('turn/start')[0];
    expect(turn).toMatchObject({ sandboxPolicy: { type: 'readOnly', networkAccess: false }, environments: [] });
    expect(turn).not.toHaveProperty('approvalPolicy');
    const key = Object.keys(params.config).find(k => k.startsWith('mcp_servers.canvas_'))!;
    const serverName = key.split('.')[1]!;
    const call = client({ args: params.config[key].args, release() {} });
    const elicit = (id: number) => fake.write({ id, method: 'mcpServer/elicitation/request', params: {
      threadId: THREAD_ID, turnId: TURN_ID, serverName, mode: 'form', message: 'Allow ask_project?',
      requestedSchema: { type: 'object', properties: {} },
    } });
    return { call, elicit, serverName };
  };
  return { fake, engine, profile, card, cards, answer, open };
}

it.each(['never', 'on-request'] as const)('starts a project coordinator read-only with configured %s and native lookup', async policy => {
  const f = await fixture('codex');
  const { engine, profile, fake } = await coordinator(f, policy);
  await engine.start({ cwd: f.a, text: 'Fixture', provider: 'codex', mode: 'full-access', images: [], model: null, effort: null }, { project: profile });
  const params = fake.requests('thread/start')[0];
  expect(params).toMatchObject({ approvalPolicy: policy, sandbox: 'read-only', environments: [] });
  expect(params.dynamicTools.map((t: { name: string }) => t.name)).toContain('find_project_assets');
  expect(fake.requests('turn/start')[0]).not.toHaveProperty('approvalPolicy');
});

it('restores the lookup, withdraws expired cards, separates provider and payload consent and delivers only once', async () => {
  const f = await fixture('codex');
  const c = await coordinator(f, 'on-request');
  const { call, elicit } = await c.open();
  const names = await call('list');
  expect(names).toEqual(expect.arrayContaining(['discover_projects', 'ask_project', 'find_project_assets']));
  expect(names).not.toContain('create_chat');
  expect(names).not.toContain('offer_project_result');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const discovery = () => call('discover_projects', { query: 'garden' });
  const expired = expect(discovery()).rejects.toThrow('expired without an answer');
  await vi.waitFor(() => expect(c.cards()).toHaveLength(1));
  const old = c.cards()[0]!;
  await vi.advanceTimersByTimeAsync(90_001);
  await expired;
  vi.useRealTimers();
  expect(c.cards()).toHaveLength(0);
  expect(c.engine.permissionState(THREAD_ID)?.items.find(i => i.id === old.id)).toMatchObject({ status: 'expired' });
  await expect(c.engine.answerApproval(THREAD_ID, old.id, 'allow')).rejects.toThrow('no longer waiting');
  const denied = expect(discovery()).rejects.toThrow('declined');
  await c.answer('deny', 'Share project names?');
  await denied;
  const both = Promise.all([discovery(), discovery()]);
  await c.answer('allow', 'Share project names?');
  expect(await both).toEqual([['Other-Garden'], ['Other-Garden']]);
  expect(f.approve).toHaveBeenCalledTimes(3);

  execFileSync('/usr/bin/git', ['init', '-q'], { cwd: f.b });
  await fs.writeFile(path.join(f.b, 'logo.svg'), 'private body');
  execFileSync('/usr/bin/git', ['add', 'logo.svg'], { cwd: f.b });
  const search = () => call('find_project_assets', { project: ask.project, query: 'logo' });
  const reads = Promise.all([search(), search()]);
  await c.answer('allow', 'Share matching asset names?');
  expect((await reads).map(r => r.paths)).toEqual([['logo.svg'], ['logo.svg']]);
  expect(f.approve).toHaveBeenCalledTimes(4);
  elicit(700);
  await c.answer('deny', 'Allow this Codex tool call once?');
  await vi.waitFor(() => expect(c.fake.replyTo(700)?.result.action).toBe('decline'));
  elicit(701);
  await c.answer('allow', 'Allow this Codex tool call once?');
  await vi.waitFor(() => expect(c.fake.replyTo(701)?.result.action).toBe('accept'));
  expect(f.store.runs()).toHaveLength(0);
  const pair = Promise.all([call('ask_project', ask), call('ask_project', ask)]);
  await c.answer('allow', 'Send an information-only question?');
  const [first, retry] = await pair;
  expect(first).toEqual(retry);
  await f.ready();
  await f.recipient('reply_to_project', { id: first.id, outcome: 'answer', text: 'Approved answer' });
  expect(f.calls).toHaveLength(1);
  expect(f.notes.of(c.card)).toHaveLength(1);
  expect(f.notes.of(c.card)[0]?.text).toContain('Approved answer');
  expect(f.notes.of(f.origin)).toHaveLength(0);
  await c.engine.stop();
  const restarted = await coordinator(f, 'on-request');
  const next = await restarted.open();
  expect(await next.call('list')).toContain('find_project_assets');
  expect((await next.call('project_request_status', { id: first.id })).status).toBe('answer');
  expect(restarted.cards()).toHaveLength(0);
  expect(f.post).toHaveBeenCalledOnce();
});

it.each(['on-request', 'never'] as const)('honors enforced never on a resumed thread configured for %s', async configured => {
  const f = await fixture('codex');
  const c = await coordinator(f, configured, 'never');
  const { elicit, serverName } = await c.open();
  elicit(811);
  await vi.waitFor(() => expect(c.fake.replyTo(811)?.result.action).toBe('decline'));
  const item = codexItem({ type: 'mcpToolCall', id: 'm', server: serverName, tool: 'ask_project', arguments: ask,
    status: 'failed', error: { message: 'MCP tool call requires approval, but approval policy is never' }, readOnlyHint: false,
    durationMs: 0, appContext: null, mcpAppUi: null, environmentId: null, result: null, pluginId: null }, 1, 'm');
  expect(item).toMatchObject({ output: expect.stringContaining('before Canvas could ask') });
  expect(c.cards()).toHaveLength(0);
  expect(f.approve).not.toHaveBeenCalled();
  expect(f.store.runs()).toEqual([]);
});

it('keeps provider-delivered read-only searches subject to owner approval and current project binding', async () => {
  const f = await fixture('codex');
  const c = await coordinator(f, 'never');
  const { call } = await c.open();
  const search = () => call('find_project_assets', { project: ask.project, query: 'logo' });
  const denied = expect(search()).rejects.toThrow('not approved');
  await c.answer('deny', 'Share matching asset names?');
  await denied;
  f.projects[f.a] = 'another-thread';
  await expect(search()).rejects.toThrow('no longer active');
  expect(f.approve).toHaveBeenCalledOnce();
  expect(f.store.runs()).toEqual([]);
});

it('distinguishes a lost owner prompt from explicit payload denial and queues neither', async () => {
  const f = await fixture('codex');
  const c = await coordinator(f, 'on-request');
  const { call } = await c.open();
  f.approve.mockImplementationOnce(async (_, question) => { question.onDismiss?.(); return 'deny'; });
  expect(await call('ask_project', ask)).toMatchObject({ status: 'unavailable' });
  const send = call('ask_project', ask);
  await c.answer('deny', 'Send an information-only question?');
  expect(await send).toMatchObject({ status: 'denied' });
  expect(f.store.runs()).toEqual([]);
  expect(f.calls).toHaveLength(0);
});

it('consumes the exact scoped task once on a resumed Codex target without a second general Canvas prompt', async () => {
  const f = await fixture('codex', THREAD_ID);
  const fake = new FakeAppServer();
  fake.thread.cwd = f.b;
  fake.config = { sandbox_mode: 'read-only', approval_policy: 'on-request' };
  const engine = new CodexEngine({
    codexPath: '/fake/codex', spawn: fake.spawn, home: f.b,
    agent: { cwd: f.b + '/coordinator', api: f.api, auth: { command: '/unused', args: [] }, projectFor: () => f.profile },
  });
  clean.push(() => engine.stop());
  await engine.open(THREAD_ID, () => {});
  await engine.setMode(THREAD_ID, 'read-only');
  f.send.mockImplementationOnce(async (_, text) => {
    await engine.send(THREAD_ID, text, []);
    f.calls.push(text);
  });
  f.approve.mockResolvedValueOnce('deny');
  expect(await f.worker('request_project_work', work)).toMatchObject({ status: 'denied' });
  expect(f.store.runs()).toHaveLength(0);
  const submit = () => f.worker('request_project_work', work);
  const [{ id }, retry] = await Promise.all([submit(), submit()]);
  expect(retry.id).toBe(id);
  expect(f.approve.mock.calls[1]![1]).toMatchObject({ alwaysLabel: null,
    info: { projectTask: { from: f.a, to: f.b, task: work.task } } });
  expect(f.calls).toHaveLength(0);
  await f.ready();
  expect(fake.requests('thread/resume')[0]).toMatchObject({ approvalPolicy: 'on-request', sandbox: 'read-only' });
  const create = async (n: number, prompt: string, turnId = TURN_ID) => {
    fake.write({ id: n, method: 'item/tool/call', params: { threadId: THREAD_ID, turnId, callId: 'c' + n,
      namespace: null, tool: 'create_chat', arguments: { ...pick, prompt, safety: 'strict' } } });
    await vi.waitFor(() => expect(fake.replyTo(n)).toBeDefined());
    return fake.replyTo(n)?.result.success;
  };
  const ref = 'project-task:' + id;
  expect(await create(101, ref, 'old-turn')).toBe(false);
  expect(await create(102, ref + '-wrong')).toBe(false);
  expect(await create(103, work.task + ' changed')).toBe(false);
  expect(f.create).not.toHaveBeenCalled();
  expect(await create(104, ref)).toBe(true);
  expect(await create(105, ref)).toBe(false);
  expect(f.create).toHaveBeenCalledOnce();
  expect(f.create.mock.calls[0]![0]).toMatchObject({ safety: 'strict', cwd: f.b, text: expect.stringContaining(work.task) });
  expect(engine.permissionState(THREAD_ID)?.items.some(i => i.kind === 'approval')).toBe(false);
  expect(f.approve).toHaveBeenCalledTimes(2); // one refusal, one fresh approval
  await f.relay.workerResult(f.target, 'relay-' + id, 'finished');
  expect(f.notes.of(f.origin)).toHaveLength(1);
  expect(f.post).toHaveBeenCalledOnce();
});

it.each(['before', 'during'])('keeps one scope decision with Full access selected %s a resumed Codex worker turn', async timing => {
  const f = await fixture('codex', 'named-target', THREAD_ID);
  const fake = new FakeAppServer();
  fake.thread.cwd = f.a;
  const engine = new CodexEngine({
    codexPath: '/fake/codex', spawn: fake.spawn, home: f.a, sessionTools: f.design.offer(), safetyOf: () => 'auto',
  });
  clean.push(() => engine.stop());
  await engine.open(THREAD_ID, () => {});
  await engine.setSafety(THREAD_ID, timing === 'before' ? 'turbo' : 'auto');
  await engine.send(THREAD_ID, 'Fixture task', []);
  const config = fake.requests('thread/resume')[0].config['mcp_servers.canvas_design'];
  const call = client({ args: config.args, release() {} });
  expect(await call('list')).toContain('request_project_work');
  if (timing === 'during') await engine.setSafety(THREAD_ID, 'turbo');
  else expect(fake.requests('turn/start')[0]).toMatchObject({ approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } });
  expect(engine.permissionState(THREAD_ID)?.modeNext?.allowing === true).toBe(timing === 'during');
  const cards = () => engine.permissionState(THREAD_ID)?.items.filter(i => i.kind === 'approval' && i.status === 'pending');
  f.approve.mockImplementation((id, question) => {
    expect(id).toBe(f.origin);
    return engine.askOwner(THREAD_ID, question);
  });
  const send = () => call('request_project_work', work);
  const both = Promise.all([send(), send()]);
  await vi.waitFor(() => expect(cards()).toHaveLength(1));
  expect(cards()![0]).toMatchObject({ alwaysLabel: null, info: { projectTask: { to: f.b, task: work.task } } });
  expect(f.store.runs()).toHaveLength(0);
  await engine.answerApproval(THREAD_ID, cards()![0]!.id, 'allow');
  const [one, two] = await both;
  expect(one.id).toBe(two.id);
  expect((await send()).id).toBe(one.id);
  expect(f.approve).toHaveBeenCalledOnce();
  expect(f.store.runs()).toHaveLength(1);
  expect(cards()).toHaveLength(0);
  await f.ready();
  await expect(f.recipient('project_chats', {})).rejects.toThrow('project-task:' + one.id);
  await f.recipient('create_chat', { ...pick, prompt: 'project-task:' + one.id });
  expect(f.create).toHaveBeenCalledOnce();
  expect(f.approve).toHaveBeenCalledOnce();
});

it('withdraws the launch when the initiating operation changes during the scope decision', async () => {
  const f = await fixture();
  let operation = 'first';
  f.host.operation = () => operation;
  f.approve.mockImplementationOnce(async () => { operation = 'next'; return 'allow'; });
  await expect(f.worker('request_project_work', work)).rejects.toThrow('Route changed');
  expect(f.store.runs()).toHaveLength(0);
});

function mainClient(f: Awaited<ReturnType<typeof fixture>>, card = 'acp:global') {
  const profile = canvasAgentProfile({}, 'claude-login');
  profile.bind!(card);
  return client(canvasToolsStdio(profile.tools, f.api));
}

function checkScheduler(f: Awaited<ReturnType<typeof fixture>>, relay = f.relay, store = f.store) {
  const events: string[] = [];
  const main = session({ id: 'acp:global', provider: 'acp', cwd: '/fixture/main', state: 'working' });
  const target = session({ id: f.target, cwd: f.b, state: 'working' });
  const scheduler = new RunScheduler({ store, sessions: () => [main, target], launch: run =>
    relay.launch(run, async (id, text, guard) => {
      expect(id).toBe(main.id);
      guard('idle');
      relay.statusTurn(id, text);
      events.push(text);
    }) });
  clean.push(() => scheduler.stop());
  return { events, scheduler, ready: async () => {
    main.state = 'idle';
    scheduler.tick();
    await vi.waitFor(() => expect(events).toHaveLength(1));
    await store.flush();
    return submissionKey(events[0]!)!;
  } };
}

it('checks one pending route via the bound main MCP role without exporting content or dispatching again', async () => {
  const f = await fixture();
  await f.scheduler.stop();
  f.host.mainCanvas = () => 'acp:global';
  f.sessions[0]!.state = 'working';
  const main = mainClient(f);
  const wrong = mainClient(f, 'codex:other');
  expect(await main('list')).toContain('resolve_routing_status');
  expect(await main('list')).not.toContain('request_routing_status');
  expect(await f.worker('list')).not.toContain('resolve_routing_status');
  const { id } = await f.worker('ask_project', ask);
  const request = () => f.worker('request_routing_status', { id });
  await expect(f.recipient('request_routing_status', { id })).rejects.toThrow('Unknown request');
  await expect(f.worker('request_routing_status', { id, text: 'Private message' })).rejects.toThrow();
  const s = checkScheduler(f);
  await Promise.all([request(), request(), request()]);
  expect(f.store.runs()).toHaveLength(2);
  expect(s.events).toEqual([]);
  const token = await s.ready();
  expect(token).not.toBe(id);
  for (const value of [f.a, f.b, ask.question, ask.project, id, f.origin, f.target])
    expect(s.events[0]).not.toContain(value);
  await expect(wrong('resolve_routing_status', { id: token })).rejects.toThrow();
  await expect(main('resolve_routing_status', { id: token, text: 'Untrusted reply' })).rejects.toThrow();
  await expect(main('ask_project', ask)).rejects.toThrow('cannot start');
  const resolve = () => main('resolve_routing_status', { id: token });
  const both = await Promise.allSettled([resolve(), resolve()]);
  expect(both.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(await request()).toEqual({ id, status: 'answered' });
  expect(f.post).toHaveBeenCalledOnce();
  expect(f.notes.of(f.origin)[0]?.text).toContain(id);
  expect(f.notes.of(f.origin)[0]?.text).toContain('queued');
  expect(f.notes.of(f.target)).toEqual([]);
  expect(f.sessions[0]!.state).toBe('working');
  expect(f.calls).toEqual([]);
  expect(f.create).not.toHaveBeenCalled();
  expect(f.approve).toHaveBeenCalledOnce();
  expect(s.events).toHaveLength(1);
});

it('recovers queued status checks once and never repeats an uncertain send after restart', async () => {
  const f = await fixture();
  await f.scheduler.stop();
  f.host.mainCanvas = () => 'acp:global';
  const { id } = await f.worker('ask_project', ask);
  const check = () => f.worker('request_routing_status', { id });
  await check();
  await f.relay.close();
  const restart = async () => {
    const store = await RunStore.load(f.runs);
    const relay = await ProjectRelay.open(f.journal, { ...f.host, store });
    clean.push(() => relay.close());
    f.api.background!.relay = relay;
    return { relay, store };
  };
  const { relay, store } = await restart();
  await check();
  const s = checkScheduler(f, relay, store);
  const token = await s.ready();
  await s.scheduler.stop();
  await relay.close();
  const next = await restart();
  await expect(mainClient(f)('resolve_routing_status', { id: token })).rejects.toThrow();
  expect(await check()).toMatchObject({ status: 'blocked' });
  expect(f.notes.of(f.origin)[0]?.text).toMatch(/could not confirm/);
  await next.relay.close();
  await restart();
  expect(f.post).toHaveBeenCalledOnce();
  expect(s.events).toHaveLength(1);
  expect(f.calls).toEqual([]);
});

it.each(['cancel', 'expire', 'source', 'main', 'refusal'] as const)('never shares a stale status after %s', async scenario => {
  const f = await fixture();
  await f.scheduler.stop();
  f.host.mainCanvas = () => 'acp:global';
  const { id } = await f.worker('ask_project', ask);
  const check = () => f.worker('request_routing_status', { id });
  if (scenario === 'refusal') {
    await f.relay.launch(f.store.runs()[0]!, f.send);
    await f.recipient('reply_to_project', { id, outcome: 'refused' });
    await expect(check()).rejects.toThrow();
    expect(f.store.runs().some(r => r.prompt.startsWith('Routing status'))).toBe(false);
    return;
  }
  await check();
  const s = checkScheduler(f);
  const token = await s.ready();
  if (scenario === 'cancel') await f.worker('cancel_project_request', { id });
  if (scenario === 'main') f.host.mainCanvas = () => 'codex:other';
  if (scenario === 'source') f.sessions.shift();
  const clock = scenario === 'expire' ? vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 601000) : null;
  try {
    await expect(mainClient(f)('resolve_routing_status', { id: token })).rejects.toThrow();
    await expect(check()).rejects.toThrow();
    expect(f.notes.of(f.origin).filter(n => n.text.startsWith('Routing status'))).toEqual([]);
  } finally { clock?.mockRestore(); }
});

it('does not escalate a declined request or a provider block with no receipt', async () => {
  const f = await fixture('codex');
  f.host.mainCanvas = () => 'acp:global';
  const c = await coordinator(f, 'never', 'never');
  const { call, elicit } = await c.open();
  elicit(877);
  await vi.waitFor(() => expect(c.fake.replyTo(877)?.result.action).toBe('decline'));
  await expect(call('request_routing_status', { id: crypto.randomUUID() })).rejects.toThrow('Unknown request');
  f.approve.mockResolvedValueOnce('deny');
  expect(await f.worker('ask_project', ask)).toMatchObject({ status: 'denied' });
  expect(f.store.runs()).toHaveLength(0);
  expect(f.post).not.toHaveBeenCalled();
});

it('discovers exact local pairs through worker, resumed project and global MCP without a project message', async () => {
  const f = await fixture('codex');
  const settings = await SettingsFile.load(null);
  const model = 'claude-opus-5-6';
  const agent = process.env.CANVAS_FIXTURE_LOGIN ?? 'claude-fixture';
  const named = { id: agent, name: 'Sensitive account label', command: 'claude-agent-acp', args: [], icon: 'claude' as const,
    env: { CLAUDE_CONFIG_DIR: f.a }, showInNewSession: true };
  const hidden = { ...named, id: 'private', showInNewSession: false };
  const custom = { ...named, id: 'other', args: ['--custom'] };
  await settings.update({ acpAgents: [named, hidden, custom], modelPermissions: { claude: [model + '|high', model + '|medium'] } });
  const raw = (id: string) => ({ models: [{ id, label: 'Sensitive label', isDefault: true, efforts: ['low', 'medium', 'high'] }],
    model: id, effort: 'low', modes: [], mode: '' });
  const native = vi.fn(async () => raw('disabled-model'));
  const acp = vi.fn(async (name?: string) => {
    expect(name).toBe(agent);
    return raw(model);
  });
  const models = modelOptions({ claude: { options: native }, codex: { options: native }, acp: { options: acp } }, settings, true);
  await expect(models.optionsFor('claude')).rejects.toThrow('default / default');
  native.mockClear();
  let signedIn = false;
  const account = (email: string, signedIn: boolean) => ({
    provider: 'claude' as const, email, signedIn, plan: null, windows: [], note: 'secret',
  });
  const agents = () => settings.get().acpAgents;
  let switched = false;
  let banner: string | null = null;
  const local = workerProfiles({
    agents, permissions: () => settings.get().modelPermissions, options: models.optionsFor,
    banner: p => p === 'claude' ? banner : null,
    verify: req => verifyStartLogin(req, {
      claude: { account: async () => account('secret-default', signedIn) },
      codex: { account: async () => { throw new Error('Wrong family'); } },
    }, {
      agents, read: async (family, directory) => {
        expect([family, directory]).toEqual(['claude', f.a]);
        return account(switched ? 'secret-other' : 'secret-named', true);
      },
    }),
  });
  f.host.profiles = local.list;
  f.host.mainCanvas = () => 'acp:global';
  const c = await coordinator(f, 'never', 'never', local.options);
  const { call } = await c.open();
  const exact = (provider: string) => c.profile.tools.find(t => t.name === 'worker_options')!.handler(f.api, { provider });
  expect(JSON.parse((await exact('claude')).text)).toMatchObject({ models: [], unavailable: expect.stringContaining('Signed out') });
  banner = SIGNED_OUT_BANNER;
  const args = { family: 'claude' };
  for (const query of [f.worker, call, mainClient(f)]) {
    expect(await query('list')).toContain('worker_profiles');
    const result = await query('worker_profiles', args);
    expect(result).toEqual([
      { family: 'claude', provider: 'claude', pairs: [], unavailable: expect.stringContaining('Signed out') },
      { family: 'claude', provider: 'acp:' + agent, pairs: [{ model, effort: 'high' }, { model, effort: 'medium' }] },
    ]);
  }
  expect(native).not.toHaveBeenCalled();
  expect(acp).toHaveBeenCalledTimes(3);
  expect(JSON.parse((await exact('acp:' + agent)).text)).toMatchObject({ model, models: [{ id: model, efforts: ['high', 'medium'] }] });
  acp.mockImplementationOnce(async () => { switched = true; return raw(model); });
  expect((await f.worker('worker_profiles', args))[1]).toMatchObject({ pairs: [], unavailable: expect.any(String) });
  await expect(mainClient(f, 'codex:other')('worker_profiles', args)).rejects.toThrow('unavailable');
  banner = null;
  signedIn = true;
  expect((await f.worker('worker_profiles', args))[0]).toMatchObject({ pairs: [], unavailable: expect.stringContaining('No enabled') });
  expect(await local.options('acp', 'private')).toMatchObject({ models: [], unavailable: expect.any(String) });
  acp.mockImplementationOnce(async () => { throw new Error('secret data'); });
  expect(JSON.stringify(await call('worker_profiles', args))).not.toContain('secret');
  expect(f.approve).not.toHaveBeenCalled();
  expect(f.store.runs()).toHaveLength(0);
  expect(f.create).not.toHaveBeenCalled();
  expect(f.post).not.toHaveBeenCalled();
  expect(c.fake.requests('turn/start')).toHaveLength(1); // initiating turn only
});

it('returns one actionable note on idle without a resolution, including a lost note acknowledgement', async () => {
  const f = await fixture();
  await f.scheduler.stop();
  f.host.mainCanvas = () => 'acp:global';
  const { id } = await f.worker('ask_project', ask);
  await f.worker('request_routing_status', { id });
  const s = checkScheduler(f);
  await s.ready();
  const post = f.post.getMockImplementation()!;
  f.post.mockImplementationOnce(async (...args) => { await post(...args); throw new Error('receipt lost'); });
  f.relay.idle('acp:global', { turn: 'idle', items: [] } as unknown as ChatState);
  await f.relay.close();
  expect(f.notes.of(f.origin)).toHaveLength(1);
  expect(f.notes.of(f.origin)[0]!.text).toMatch(/could not confirm/);
  expect(f.post).toHaveBeenCalledTimes(2);
  expect(s.events).toHaveLength(1);
});

it('binds a resumed Codex main status turn to an approved coordinator receipt and returns to that coordinator only', async () => {
  const f = await fixture('codex');
  await f.scheduler.stop();
  const source = await coordinator(f, 'on-request');
  const { call } = await source.open();
  const pending = call('ask_project', ask);
  await source.answer('allow', 'Send an information-only question?');
  const { id } = await pending;
  expect(await call('request_routing_status', { id })).toMatchObject({ status: 'blocked' });

  // Use a different synthetic thread for the global role.
  const main = 'codex:other';
  f.host.mainCanvas = () => main;
  const fake = new FakeAppServer();
  fake.thread.id = 'other';
  fake.thread.cwd = f.b;
  const engine = new CodexEngine({
    codexPath: '/fake/codex', spawn: fake.spawn, home: f.b,
    agent: { cwd: f.b, api: f.api, auth: { command: '/unused', args: [] } },
    onTaskUpdate(thread, u, state) {
      if (u.op === 'upsert' && u.item.kind === 'user' && !u.item.queued) f.relay.statusTurn('codex:' + thread, u.item.text);
      if (u.op === 'meta' && u.patch.turn === 'idle' && state) f.relay.idle('codex:' + thread, state);
    },
  });
  clean.push(() => engine.stop());
  await engine.open('other', () => {});
  expect(await call('request_routing_status', { id })).toMatchObject({ status: 'queued' });
  const run = f.store.runs().find(r => r.target.kind === 'session' && r.target.id === main)!;
  await f.relay.launch(run, (target, text, guard) => {
    expect(target).toBe(main);
    return engine.send('other', text, [], guard);
  });
  const config = fake.requests('thread/resume')[0].config;
  const channel = Object.keys(config).find(k => k.startsWith('mcp_servers.canvas_'))!;
  const resolve = client({ args: config[channel].args, release() {} });
  expect(await resolve('list')).toContain('resolve_routing_status');
  await expect(resolve('project_status', {})).rejects.toThrow('other Canvas tools');
  const token = run.prompt.split(' ').at(-1);
  expect(await resolve('resolve_routing_status', { id: token })).toEqual({ status: 'handled' });
  expect(f.notes.of(source.card)).toHaveLength(1);
  expect(f.notes.of(source.card)[0]!.text).toContain(id);
  expect(f.notes.of(f.origin)).toHaveLength(0);
  expect(fake.requests('turn/start')).toHaveLength(1);
  expect(source.fake.requests('turn/start')).toHaveLength(1);
  expect(f.create).not.toHaveBeenCalled();
});

it('separates an enforced provider block on the status turn from a refusal and does not requeue', async () => {
  const f = await fixture();
  await f.scheduler.stop();
  f.host.mainCanvas = () => 'acp:global';
  const { id } = await f.worker('ask_project', ask);
  const check = () => f.worker('request_routing_status', { id });
  await check();
  const s = checkScheduler(f);
  const token = await s.ready();
  const blocked = codexItem({
    type: 'mcpToolCall', id: 'tool', server: 'canvas_deadbeef', tool: 'resolve_routing_status', status: 'failed',
    arguments: { id: token }, readOnlyHint: false, result: null,
    error: { message: 'MCP tool call requires approval, but approval policy is never' },
    durationMs: 0, appContext: null, pluginId: null, environmentId: null, mcpAppUi: null,
  }, 1, 'tool');
  f.relay.idle('acp:global', { turn: 'idle', items: [blocked!] } as ChatState);
  await f.relay.close();
  expect(await check()).toMatchObject({ status: 'blocked' });
  expect(f.notes.of(f.origin)[0]?.text).toContain('provider blocked');
  expect(f.notes.of(f.origin)[0]?.text).not.toContain(token);
  expect(f.post).toHaveBeenCalledOnce();
  expect(s.events).toHaveLength(1);
  expect(f.approve).toHaveBeenCalledOnce();
});

it('uses exact runtime Codex pairs per profile and discards a stale policy during verification', async () => {
  const f = await fixture('codex');
  const settings = await SettingsFile.load(null);
  const named = { id: 'second', name: 'Secret label', command: 'codex-acp', args: [], icon: 'codex' as const,
    env: { CODEX_HOME: f.b }, showInNewSession: true };
  await settings.update({ acpAgents: [named], modelPermissions: { codex: ['native|low', 'alternate|high'] } });
  const raw = async (id: string) => ({ models: [{ id, label: 'secret', isDefault: true, efforts: ['low', 'high'] }],
    model: id, effort: null, modes: [], mode: '' });
  const models = modelOptions({
    claude: { options: vi.fn() }, codex: { options: () => raw('native') },
    acp: { options: agent => raw(agent === named.id ? 'alternate' : 'unexpected') },
  }, settings, true);
  let change = false;
  f.host.profiles = workerProfiles({
    agents: () => settings.get().acpAgents, permissions: () => settings.get().modelPermissions, options: models.optionsFor,
    verify: async req => {
      if (change && req.loginBinding) await settings.update({ modelPermissions: { codex: ['native|low'] } });
      return req.agent ?? req.provider;
    },
  }).list;
  const list = () => f.worker('worker_profiles', { family: 'codex' });
  expect(await list()).toEqual([
    { provider: 'codex', family: 'codex', pairs: [{ model: 'native', effort: 'low' }] },
    { provider: 'acp:second', family: 'codex', pairs: [{ model: 'alternate', effort: 'high' }] },
  ]);
  change = true;
  await expect(list()).rejects.toThrow('configuration changed');
  expect(f.approve).not.toHaveBeenCalled();
  expect(f.store.runs()).toHaveLength(0);
});
