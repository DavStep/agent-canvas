import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { markSubmission, submissionKey } from '../../shared/operations.ts';
import { continuePrompt } from '../../shared/interruption.ts';
import type { ChatItem, ChatState } from '../../shared/chat.ts';
import type { BoardPlan } from '../../shared/plans.ts';
import { boardPlanViews, chatPlan } from '../../web/src/plans/boardPlans.ts';
import { session } from '../../web/src/testSession.ts';
import { WorkerResults } from '../agent/workerResults.ts';
import { RunScheduler } from '../runs/scheduler.ts';
import { RunStore } from '../runs/store.ts';
import { legacyContinuation } from '../engines/acp/continuation.ts';
import { AcpEngine } from '../engines/acp/engine.ts';
import { AcpRecords, type AcpRecord } from '../engines/acp/records.ts';

const folders: string[] = [];
afterEach(async () => { for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true }); });
const now = Date.now();
const cut = { kind: 'killed' as const, reason: 'Disconnected', at: now - 2000, resetsAt: null };
const prompt = continuePrompt(cut);
const user = (text: string, id = text): ChatItem => ({ kind: 'user', id, at: Date.now(), text, images: [] });
const answer = (text: string): ChatItem => ({ kind: 'assistant', id: 'answer', at: Date.now(), text, streaming: false });
const stop = user('[Request interrupted by user]');
const state = (items: ChatItem[], turn: ChatState['turn'] = 'idle') => ({ items, turn } as ChatState);
const original = (key: string) => state([user(markSubmission('Improve animation', key)), stop]);
const terminal = { op: 'meta', patch: { turn: 'idle' } } as const;
const owner = 'owner', workers = ['acp:w1', 'acp:w2', 'acp:w3', 'acp:w4'];

async function fixture() {
  const dir = await mkdtemp(path.join(tmpdir(), 'continue-plan-'));
  folders.push(dir);
  const file = path.join(dir, 'deliveries.json');
  const deliveries = workers.map((worker, i) => ({ worker, key: 'job-' + i, origin: owner, sent: true, at: now - 5000,
    title: 'Improve animation', delivered: true, outcome: 'interrupted', superseded: true }));
  await writeFile(file, JSON.stringify({ deliveries }));
  const read = vi.fn(), post = vi.fn();
  const open = () => WorkerResults.open(file, { read, post });
  let results = await open();
  const store = await RunStore.load(null);
  const run = store.queue({ target: { kind: 'session', id: 'qa' }, returnTo: owner, by: 'orchestrator', after: workers, prompt: 'Check wave' });
  const plan: BoardPlan = { owner, title: 'Animations', createdAt: now - 6000, updatedAt: now, steps: [
    ...deliveries.map((r, i) => ({ id: String(i), title: r.title, chat: r.worker, assignmentId: r.key, linkedAt: r.at })),
    { id: 'qa', title: 'Check wave', chat: 'qa', queue: { id: run.id, after: workers, mode: 'all' } },
  ] };
  const sessions = [...workers, 'qa'].map(id => session({ id, provider: 'acp', stateSince: now + 1000 }));
  const launch = vi.fn(async () => 'qa');
  const linkedPlans = () => ({ plans: [plan], workerAssignments: results.assignments() });
  const scheduler = new RunScheduler({ store, sessions: () => sessions, linkedPlans, launch });
  const view = () => {
    scheduler.tick();
    const ctx = { ...linkedPlans(), sessions, runs: scheduler.views() };
    const chat = chatPlan(ctx, owner)!;
    expect(boardPlanViews(ctx, now).get(owner)).toEqual(chat);
    return chat.steps.map(s => s.word);
  };
  const resume = async (i: number, previous = original('job-' + i)) => {
    const worker = workers[i]!;
    let running!: ChatState;
    await results.resume(worker, previous, prompt, async text => {
      const item = user(text);
      expect(submissionKey(text)).toBeTruthy();
      running = state([...previous.items, item], 'running');
      results.update(worker, { op: 'upsert', item }, running, false);
      results.update(worker, { op: 'meta', patch: { turn: 'running' } }, running, false);
      return worker;
    });
    return running;
  };
  return { dir, file, view, resume, sessions, scheduler, launch, read, post, get results() { return results; },
    reopen: async () => { await results.flush(); results = await open(); await results.recover(); } };
}

it('follows four same-assignment resumes on both surfaces and only releases the wave once', async () => {
  const f = await fixture();
  try {
    expect(f.view()).toEqual([...workers.map(() => 'Interrupted'), 'Blocked']);
    const stale = { ...f.sessions[0]! };
    Object.assign(f.sessions[0]!, { state: 'needs_you', need: 'interrupted', interruption: cut });
    const first = await f.resume(0);
    expect(f.view().slice(0, 2)).toEqual(['In progress', 'Interrupted']);
    Object.assign(f.sessions[0]!, stale, { interruption: undefined });
    const turns = [first, ...await Promise.all([1, 2, 3].map(i => f.resume(i)))];
    expect(f.view()).toEqual([...workers.map(() => 'In progress'), 'Waiting']);
    Object.assign(f.sessions[0]!, { state: 'working', rawStatus: 'busy' });
    expect(f.view()[0]).toBe('In progress');
    Object.assign(f.sessions[0]!, stale);
    const approvals = state([...first.items, { kind: 'approval', status: 'pending' } as ChatItem], 'running');
    f.results.update(workers[0]!, { op: 'upsert', item: approvals.items.at(-1)! }, approvals, false);
    expect(f.view()[0]).toBe('Needs approval');
    f.read.mockImplementation(async (worker: string) => ({ state: turns[workers.indexOf(worker)], interrupted: false }));
    await f.results.flush();
    // Simulate a crash after provider acceptance but before the sent flag was persisted.
    const disk = JSON.parse(await readFile(f.file, 'utf8'));
    delete disk.deliveries.at(-1).sent;
    await writeFile(f.file, JSON.stringify(disk));
    await f.reopen();
    expect(f.view().slice(0, 4)).toEqual(workers.map(() => 'In progress'));
    for (const [i, worker] of workers.entries()) {
      expect(f.launch).not.toHaveBeenCalled();
      const finished = state([...turns[i]!.items, answer('Outcome: Changed · unverified')]);
      f.results.update(worker, terminal, finished, false);
      f.results.update(worker, terminal, finished, false);
      await f.results.flush();
      f.view();
    }
    await vi.waitFor(() => expect(f.launch).toHaveBeenCalledOnce());
    await f.reopen();
    expect(f.view().slice(0, 4)).toEqual(workers.map(() => 'Done'));
    expect(f.post).toHaveBeenCalledTimes(4);
    expect(f.launch).toHaveBeenCalledOnce();
    expect(JSON.parse(await readFile(f.file, 'utf8')).deliveries.slice(0, 4).every((d: { outcome: string }) => d.outcome === 'interrupted')).toBe(true);
  } finally { await f.scheduler.stop(); }
});

it('isolates rapid attempts, failed sends, late events, unrelated prompts, stops and failed answers', async () => {
  const f = await fixture();
  try {
    const [a, b, c, d] = workers as [string, string, string, string];
    const refused = vi.fn(async () => { throw new Error('Offline'); });
    await expect(f.results.resume(a, original('job-0'), prompt, refused)).rejects.toThrow('Offline');
    expect(f.view()[0]).toBe('Interrupted');
    const sending = f.resume(0);
    await expect(f.results.resume(a, original('job-0'), prompt, refused)).rejects.toThrow('already starting');
    const first = await sending;
    const old = state(first.items);
    f.results.update(a, terminal, old, true);
    const next = await f.resume(0, old);
    f.results.update(a, terminal, old, true);
    f.results.update(a, terminal, next, true);
    f.results.update(a, terminal, state([...old.items, stop]), true);
    f.results.update(a, { op: 'upsert', item: stop }, state([...old.items, stop]), true);
    f.results.update(a, { op: 'upsert', item: first.items.at(-1)! }, old, false);
    expect(f.view()[0]).toBe('In progress');
    f.results.update(a, terminal, state([...next.items, answer('Outcome: Answer only')]), false);
    const other = vi.fn(async () => b);
    await f.results.resume(b, state([...original('job-1').items, user('Something else')]), prompt, other);
    expect(other).toHaveBeenCalledWith(prompt);
    f.results.update(b, terminal, state([user(prompt), answer('Unrelated success')]), false);
    const stopped = await f.resume(2);
    f.results.update(c, terminal, state([...stopped.items, { kind: 'notice', level: 'info', text: 'Stopped', at: now, id: 'stop' }]), false);
    const failed = await f.resume(3);
    f.results.update(d, terminal, state([...failed.items, answer('Outcome: Blocked')]), false);
    await f.reopen();
    expect(f.view()).toEqual(['Done', 'Interrupted', 'Stopped', 'Blocked', 'Blocked']);
    expect(f.launch).not.toHaveBeenCalled();
    expect(f.results.assignments()[0]?.attemptId).toBe(submissionKey((next.items.at(-1) as { text: string }).text));
  } finally { await f.scheduler.stop(); }
});

it('repairs a pre-marker Claude Continue only with the linked prompt, interruption, exact session and final answer', async () => {
  const f = await fixture();
  try {
    const file = path.join(f.dir, 'native.jsonl');
    const record = { sessionId: 'native', lastPrompt: prompt, lastPromptAt: now, lastAnswer: 'Ready', updatedAt: now + 30,
      outcome: { kind: 'answer', declared: true } } as AcpRecord;
    const row = (content: string, at: number, type = 'user') => ({ sessionId: 'native', type,
      timestamp: new Date(at).toISOString(), uuid: crypto.randomUUID(), message: { content, stop_reason: 'end_turn' } });
    const marked = row(markSubmission('Improve animation', 'job-0'), now - 4000);
    const interrupted = row('[Request interrupted by user]', now - 1000);
    const resume = row(prompt, now);
    const final = row('Outcome: Answer only\nReady', now + 10, 'assistant');
    const read = (id: string) => legacyContinuation(file, record, id, now - 5000);
    const write = (...rows: unknown[]) => writeFile(file, rows.map(r => JSON.stringify(r)).join('\n'));
    for (const invalid of [[marked, resume, final], [marked, interrupted, row('Different job', now), resume, final],
      [marked, interrupted, { ...resume, sessionId: 'other' }, final], [marked, interrupted, resume], [marked, interrupted, resume, final, interrupted]]) {
      await write(...invalid);
      expect(await read('job-0')).toBeUndefined();
    }
    await write(marked, { ...row('Skill', now - 3000), isMeta: true }, interrupted, resume, final);
    await f.results.restoreContinuations(f.results.assignments(), a => read(a.id));
    await f.reopen();
    expect(f.view().slice(0, 2)).toEqual(['Done', 'Interrupted']);
    expect(f.results.assignments()[0]?.attemptId).toBe(resume.uuid);
    expect(f.post).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
  } finally { await f.scheduler.stop(); }
});

it('tracks a real ACP prompt failure, Continue, approval and final result through the provider callbacks', async () => {
  const f = await fixture();
  const signal = path.join(f.dir, 'signal');
  const results = new WorkerResults(null, [], { read: f.read, post: f.post });
  const engine = new AcpEngine({
    agents: () => [{ id: 'fake', name: 'Fake', command: process.execPath,
      args: [path.resolve('fixtures/acp/fake-agent.mjs')], env: {}, icon: 'agent' }],
    records: await AcpRecords.load(null), env: { PATH: process.env.PATH ?? '' }, shell: '/bin/sh',
    resolve: async a => a.command,
    onTaskUpdate(id, u, chat, interrupted) {
      if (chat) results.update('acp:' + id, u, chat, !!interrupted);
    },
  });
  try {
    const worker = await results.deliver(owner, null, 'fail when ' + signal, async text =>
      'acp:' + await engine.start({ provider: 'acp', agent: 'fake', cwd: f.dir, model: null, effort: null, mode: null, text, images: [] }), 'original');
    const id = worker.slice(4);
    await writeFile(signal, '');
    await vi.waitFor(() => expect(results.outcome('original')).toBe('interrupted'));
    const previous = await engine.open(id, () => {});
    const continuation = continuePrompt(engine.interruptions.get(id)!);
    await results.resume(worker, previous, continuation, async text => {
      await engine.send(id, text, []);
      return worker;
    });
    const receipt = () => results.assignments()[0]!;
    expect(receipt()).toMatchObject({ id: 'original', working: true, attemptId: expect.any(String) });
    await vi.waitFor(() => expect(receipt().outcome).toBe('permission'));
    results.update(worker, terminal, previous, true);
    expect(receipt().outcome).toBe('permission');
    const ask = engine.permissionState(id)!.items.find(i => i.kind === 'approval')!;
    await engine.answerApproval(id, ask.id, 'allow');
    await vi.waitFor(() => expect(results.outcome('original')).toBe('finished'));
    await results.flush();
    expect(receipt().evidence).toBeDefined();
    expect(f.post.mock.calls.map(c => [c[2], c[3]])).toEqual([['original', 'interrupted'], [receipt().attemptId, 'finished']]);
  } finally { await engine.stop(); await f.scheduler.stop(); }
});

it('keeps the later usage limit on an older Claude Continue and can resume it again after reopening', async () => {
  const f = await fixture();
  try {
    const file = path.join(f.dir, 'legacy.jsonl');
    const interrupt = { ...cut, kind: 'error' as const, at: now + 3000, reason: 'Usage limit reached' };
    const record = { sessionId: 'native', lastPrompt: prompt, lastPromptAt: now, interruption: interrupt } as AcpRecord;
    const history = [...original('job-0').items, user(prompt)] as Extract<ChatItem, {kind:'user'}>[];
    await writeFile(file, history.map((item, i) => JSON.stringify({ type: 'user', message: { content: item.text },
      uuid: crypto.randomUUID(), sessionId: record.sessionId, timestamp: new Date(now - (2 - i) * 1000).toISOString() })).join('\n'));
    await f.results.restoreContinuations(f.results.assignments(), a => legacyContinuation(file, record, a.id, a.at));
    await f.reopen();
    expect(f.results.assignments()[0]).toMatchObject({ id: 'job-0', attemptId: expect.any(String), outcome: 'interrupted' });
    await f.results.resume(workers[0]!, state(history), continuePrompt(interrupt), async text => {
      const item = user(text);
      f.results.update(workers[0]!, { op: 'upsert', item }, state([...history, item], 'running'), false);
      return workers[0]!;
    });
    expect(f.view()[0]).toBe('In progress');
    expect(f.launch).not.toHaveBeenCalled();
  } finally { await f.scheduler.stop(); }
});
