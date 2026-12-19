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
async function fixture(provider: 'acp' | 'codex' = 'acp') {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'relay-')));
  clean.push(() => fs.rm(dir, { recursive: true, force: true }));
  const a = path.join(dir, 'First'), b = path.join(dir, 'Other-Garden');
  await fs.mkdir(a); await fs.mkdir(b);
  const origin = provider + ':requester', target = provider + ':named-target';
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
  const worker = client(design.stdio({ provider, cwd: a, id: () => 'requester' }));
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
  return { a, b, sessions, worker, delegated, recipient, origin, target, host, relay, approve, post, stop, notes, projects, wake, ready, idle, calls, store,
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
  await expect(launch()).rejects.toThrow('No active task');
  expect(f.approve).toHaveBeenCalledOnce();
  expect(f.create).toHaveBeenCalledOnce();
  expect(f.post).toHaveBeenCalledOnce();
  expect(f.notes.of(f.origin)[0]?.text).toContain('completed');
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
