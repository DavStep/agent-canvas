import { expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ChatItem, ChatState } from '../../shared/chat.ts';
import { markBrief } from '../../shared/brief.ts';
import { RunStore } from '../runs/store.ts';
import { WorkerResults } from './workerResults.ts';
import { OperationActivity } from './operationActivity.ts';

it('persists the captured request through a delayed dispatch, retry and restart while a reused coordinator receives another request', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'operation-activity-'));
  try {
    const activities = path.join(dir, 'activity.json'), deliveries = path.join(dir, 'deliveries.json'), queue = path.join(dir, 'queue.json');
    const journal = await OperationActivity.open(activities, vi.fn());
    const item = (id: string, text: string, at: number): ChatItem => ({ kind: 'user', id, text, at, images: [] });
    const first = item('request-1', 'Release candidate', 1), second = item('request-2', 'Gather feedback', 2);
    const state = (items: ChatItem[]) => ({ items, turn: 'running' } as ChatState);
    journal.update('owner', { op: 'upsert', item: first }, state([first]), false, () => undefined);
    const op = journal.request('owner')!;
    const store = await RunStore.load(queue);
    const run = store.queue({ returnTo: 'owner', operation: op, target: { kind: 'session', id: 'worker' }, after: [], prompt: 'Publish', by: 'orchestrator' });
    journal.update('owner', { op: 'upsert', item: second }, state([first,second]), false, () => undefined);
    expect(journal.request('owner')!.id).not.toBe(op.id);
    await store.markFailed(run.id, 'Test gate');
    store.apply({ type: 'retryRun', id: run.id, attempt: 1 }, 'owner');
    await store.flush();
    const recovered = (await RunStore.load(queue)).run(run.id)!;
    expect(recovered.operation).toEqual(op);
    const deps = { post: vi.fn(), read: vi.fn() };
    const results = await WorkerResults.open(deliveries, deps);
    const send = vi.fn(async (text: string) => {
      const prompt = item('worker-message', text, 4), st = state([prompt]);
      st.plan = [{ step: 'Gather release checks', status: 'inProgress' }];
      journal.update('worker', { op: 'upsert', item: prompt }, st, false, key => results.operation(key, 'worker'));
      expect(journal.step('worker', run.id)).toBe('Gather release checks');
      st.plan = [{ step: 'Publish candidate', status: 'inProgress' }];
      journal.update('worker', { op: 'meta', patch: { plan: st.plan } }, st, false, key => results.operation(key, 'worker'));
      expect(journal.step('worker', run.id)).toBe('Publish candidate');
      expect(journal.request('worker')).toEqual({ ...op, via: run.id });
      return 'worker';
    });
    const brief = markBrief('Summary: Publish the signed candidate', { from: 'orchestrator' });
    for (let i = 0; i < 2; i++) await results.deliver('owner', 'worker', brief, send, run.id, undefined, { after: [], mode: 'all' }, recovered.operation);
    expect(send).toHaveBeenCalledTimes(1);
    await journal.flush(); await results.flush();
    const restored = await WorkerResults.open(deliveries, deps);
    expect(restored.assignments()).toMatchObject([{ id: run.id, title: 'Publish the signed candidate', operation: op }]);
    expect((await OperationActivity.open(activities, vi.fn())).views().map(r => [r.id,r.word])).toEqual([
      [op.id, 'Outcome unknown'], [journal.request('owner')!.id, 'Last seen working'],
    ]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('keeps a recognized dispatch on its originating request after commentary, worker reuse and reload', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'main-action-'));
  try {
    const file = path.join(dir, 'requests.json'), journal = await OperationActivity.open(file, vi.fn());
    const first: ChatItem = { kind: 'user', id: 'a', at: 10, text: 'Go ahead', images: [] };
    const state = { items: [first], turn: 'running' } as ChatState;
    journal.update('owner', { op: 'upsert', item: first }, state, false, () => undefined);
    const request = journal.request('owner')!;
    const assigned: ChatItem = { ...first, id: 'b', at: 11, text: '<!-- canvas-result assigned -->\nProceed' };
    const tool: ChatItem = { kind: 'tool', tool: 'command', id: 'tool', at: 12, name: 'shell', target: 'gh workflow run build.yml',
      status: 'running', output: null, exitCode: null, diffs: [] };
    journal.update('worker', { op: 'upsert', item: tool }, { ...state, items: [assigned, tool] }, false, () => request);
    const next: ChatItem = { ...first, id: 'c', at: 20, text: 'Read the CI logs' };
    journal.update('owner', { op: 'upsert', item: next }, { ...state, items: [first, next] }, false, () => undefined);
    journal.update('owner', { op: 'upsert', item: tool }, { ...state, items: [first, tool, next] }, false, () => undefined);
    await journal.flush();
    const restored = await OperationActivity.open(file, vi.fn());
    expect(restored.views().map(r => [r.title, r.mainAction])).toEqual([['Go ahead', 'ci'], ['Read the CI logs', undefined]]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
