import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import type { ChatItem, ChatState } from '../../shared/chat.ts';
import { markBrief } from '../../shared/brief.ts';
import { ChatNotes } from '../chatNotes.ts';
import { WorkerResults, workerResult } from './workerResults.ts';
import { projectProfile, type ProjectActions } from './project.ts';
import type { CanvasApi } from './tools.ts';
import { session } from '../../web/src/testSession.ts';

const user = (text: string, id = 'u'): ChatItem => ({ kind: 'user', at: 10, id, text, images: [] });
const answer = (text: string): ChatItem => ({ kind: 'assistant', at: 12, id: 'a', text, streaming: false });
const state = (items: ChatItem[], turn: ChatState['turn'] = 'idle') => ({ items, turn } as ChatState);
const tag = '<!-- canvas-result first -->';
const notice = (text: string, level: 'info' | 'error'): ChatItem => ({ kind: 'notice', id: 'n', at: 12, text, level });

it('separates a stopped, interrupted, blocked, waiting and superseded submission', () => {
  const u = user(tag);
  expect(workerResult(state([u, notice('Stopped', 'info'), user('Other'), answer('Another result')]), 'first')?.outcome).toBe('stopped');
  expect(workerResult(state([u, notice('Lost provider', 'error')]), 'first')?.outcome).toBe('interrupted');
  expect(workerResult(state([u, user('[Request interrupted by user]')]), 'first')?.outcome).toBe('stopped');
  expect(workerResult(state([u, answer('Outcome: Blocked\nCould not complete the merge.')]), 'first')?.outcome).toBe('blocked');
  expect(workerResult(state([u, { kind: 'approval', status: 'pending' } as ChatItem], 'running'), 'first')?.outcome).toBe('permission');
  expect(workerResult(state([u, user('Other'), answer('Another result')]), 'first')).toEqual({ outcome: 'unknown' });
  expect(workerResult(state([u, { ...answer('First result'), kind: 'assistant', streaming: false, text: 'First result', final: true }, user('Other'), answer('Another result')]), 'first')?.excerpt).toBe('First result');
});

it('returns the actual worker result to the originating orchestrator once through retries and restart', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'worker-delivery-'));
  const file = path.join(dir, 'deliveries.json'), notesFile = path.join(dir, 'notes.json');
  try {
    let transcript = state([]);
    let notes = await ChatNotes.load(notesFile);
    const deps = { read: async () => ({ state: transcript, interrupted: false }),
      post: vi.fn(async (origin, worker, key, outcome, excerpt) => {
        await notes.add(origin, outcome + ' · ' + excerpt, 'info', { key, worker }).saved;
      }) };
    let results = await WorkerResults.open(file, deps);
    const create = vi.fn(async (req) => { transcript = state([user(req.text)], 'running'); return 'worker'; });
    const failure = vi.fn();
    const actions: ProjectActions = {
      sessions: () => [session({ id: 'worker', cwd: '/example' })], folders: async () => ['/example'], isOrchestrator: id => id === 'origin',
      orchestratorId: () => 'origin', options: vi.fn(), create, send: vi.fn(), rename: vi.fn(), attachments: async () => [],
      deliver: (...args) => results.deliver(...args), previousCreate: (origin, key) => results.previousCreate(origin, key),
      failure: (f, upstream) => failure(f, results.reference(f.origin!, upstream!)),
    };
    const profile = () => projectProfile({ folder: '/example', connection: 'codex-api' }, { ...actions });
    const call = (name: string, args: object) => profile().tools.find(t => t.name === name)!.handler({} as CanvasApi, { ...args });
    const args = { title: 'Sync example', provider: 'codex', prompt: 'private fixture prompt' };
    expect(await call('create_chat', args)).toMatchObject({ text: 'worker', isError: false });
    const rejected = await call('continue_chat', { id: 'origin', after: ['worker'], prompt: 'Relay' });
    expect(rejected.isError).toBe(true);
    expect(failure.mock.calls[0]?.[0]).toMatchObject({ origin: 'origin', reason: 'self' });
    const key = failure.mock.calls[0]![1];
    expect(key).toBeTruthy();
    expect(actions.send).not.toHaveBeenCalled();
    expect(await readFile(file, 'utf8')).not.toContain(args.prompt);
    results = await WorkerResults.open(file, deps);
    expect(await call('create_chat', args)).toMatchObject({ text: 'worker', isError: false });
    expect(create).toHaveBeenCalledTimes(1);
    transcript = state([...transcript.items, answer('Sync completed on the checked revision.')]);
    await Promise.all([results.recover(), results.recover()]);
    await results.flush();
    results.update('worker', { op: 'meta', patch: { turn: 'idle' } }, transcript, false);
    expect(results.outcome(key)).toBe('finished');
    expect(deps.post).toHaveBeenCalledTimes(1);
    notes = await ChatNotes.load(notesFile);
    expect(notes.merge('origin', state([])).items).toEqual([expect.objectContaining({ worker: 'worker', text: 'finished · Sync completed on the checked revision.' })]);
    expect(notes.of('other')).toHaveLength(0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('coalesces sends with the same run key and refuses an ambiguous outcome association', async () => {
  const results = await WorkerResults.open(null, { read: vi.fn(), post: vi.fn() });
  const send = vi.fn(async () => 'worker');
  const brief = markBrief('Work', { from: 'orchestrator' });
  await Promise.all([1, 2].map(() => results.deliver('origin', 'worker', brief, send, 'one')));
  await results.deliver('origin', 'worker', brief, send, 'two');
  expect(send).toHaveBeenCalledTimes(2);
  expect(results.reference('origin', 'worker')).toBeUndefined();
});

it('projects the marked assignment, its saved dependencies and owner hold across restart', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'assignment-projection-'));
  const file = path.join(dir, 'receipts.json');
  let transcript = state([]);
  const deps = { read: async () => ({ state: transcript, interrupted: false }), post: async () => {} };
  try {
    let results = await WorkerResults.open(file, deps);
    await results.deliver('origin', null, markBrief('Private fixture prompt', { from: 'orchestrator', title: 'Review build' }), async text => {
      transcript = state([user(text)], 'running');
      return 'worker';
    }, 'gate', undefined, { after: ['plan:verify'], mode: 'all' });
    results.update('worker', { op: 'meta', patch: { turn: 'running' } }, transcript, false);
    expect(results.assignments()).toEqual([{ id: 'gate', title: 'Review build', worker: 'worker', origin: 'origin',
      at: expect.any(Number), working: true, outcome: 'pending', queue: { after: ['plan:verify'], mode: 'all' } }]);
    transcript.items.push({ kind: 'approval', status: 'pending' } as ChatItem);
    results.update('worker', { op: 'upsert', item: transcript.items.at(-1)! }, transcript, false);
    await results.flush();
    results = await WorkerResults.open(file, deps);
    expect(results.assignments()[0]?.outcome).toBe('permission');
    transcript = state([transcript.items[0]!, answer('Private fixture answer')]);
    await results.recover();
    await results.flush();
    expect(results.assignments()[0]).toMatchObject({ id: 'gate', outcome: 'finished', queue: { after: ['plan:verify'] } });
    expect(JSON.stringify(results.assignments())).not.toContain('Private fixture');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('keeps an in-turn question reply in its assignment, and classifies an unacknowledged stop on recovery', () => {
  const first = user(tag);
  const reply = { ...user('Yes'), questionAnswers: { q: 'Yes' } };
  const result = workerResult(state([first, answer('Can I proceed?'), reply, answer('Outcome: Changed · unverified · released v1.2.3')]), 'first');
  expect(result).toMatchObject({ outcome: 'finished', evidence: { outcome: { where: { at: 'released', version: 'v1.2.3' } } } });
  expect(workerResult(state([first]), 'first', false, true)).toEqual({ outcome: 'stopped' });
  expect(workerResult(state([first]), 'first', true, true)).toEqual({ outcome: 'interrupted' });
});

it('keeps a queued continuation dispatched during startup out of recovery of the previous idle turn', async () => {
  const stale = state([user('Previous job'), answer('Outcome: Changed · verified · merged to main')]);
  const read = vi.fn(async () => ({ state: stale, interrupted: false }));
  const post = vi.fn(async () => {});
  const results = await WorkerResults.open(null, { read, post });
  let prompt!: ChatItem;
  await results.deliver('origin', 'worker', 'Next job', async text => {
    prompt = user(text);
    await results.recover(); // first refresh resolves while turn/start is in flight
    await results.flush();
    return 'worker';
  }, 'run-next', undefined, { after: ['release'], mode: 'all' });
  await results.recover(); // even a delayed first refresh must ignore a new send
  await results.flush();
  expect(read).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(results.assignments()[0]).toMatchObject({ id: 'run-next', outcome: 'pending' });
  const terminal = state([...stale.items, prompt, answer('Outcome: Changed · unverified · merged to main')]);
  results.update('worker', { op: 'meta', patch: { turn: 'idle' } }, terminal, false);
  await results.flush();
  expect(post).toHaveBeenCalledExactlyOnceWith('origin', 'worker', 'run-next', 'finished', 'Outcome: Changed · unverified · merged to main');
  expect(results.assignments()[0]?.evidence?.outcome.kind).toBe('unverified');
});

it('leaves an outstanding delivery observable when the first idle history has no marked turn yet', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'delayed-result-'));
  try {
    const file = path.join(dir, 'deliveries.json');
    const deps = { read: async () => ({ state: state([user('Other'), answer('Old answer')]), interrupted: false }), post: vi.fn(async () => {}) };
    const before = await WorkerResults.open(file, deps);
    await before.deliver('origin', 'worker', 'Work', async () => 'worker', 'first');
    const after = await WorkerResults.open(file, deps);
    await after.recover();
    await after.flush();
    expect(deps.post).not.toHaveBeenCalled();
    after.update('worker', { op: 'meta', patch: { turn: 'idle' } }, state([user(tag), answer('Actual result')]), false);
    await after.flush();
    expect(deps.post).toHaveBeenCalledExactlyOnceWith('origin', 'worker', 'first', 'finished', 'Actual result');
    expect((await WorkerResults.open(file, deps)).outcome('first')).toBe('finished');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
