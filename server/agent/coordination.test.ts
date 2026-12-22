import { expect, it, vi } from 'vitest';
import { withFiles } from '../../shared/attachments.ts';
import { markBrief } from '../../shared/brief.ts';
import type { ChatItem, ChatState } from '../../shared/chat.ts';
import { markSubmission } from '../../shared/operations.ts';
import { itemUpdates } from '../engines/codex/map.ts';
import { OperationActivity } from './operationActivity.ts';
import { WorkerResults, workerResult } from './workerResults.ts';

const note = markBrief('Additional context', { from: 'agent' });
const task = withFiles('codex', markBrief('Verify the fix', { from: 'orchestrator' }), [{ name: 'input.json', path: '/fixture/input.json' }]);
const user = (text: string, clientId: string) => ({ type: 'userMessage', clientId, id: clientId, content: [{ type: 'text', text }] });
const final = { type: 'agentMessage', id: 'answer', phase: 'final_answer', text: 'Outcome: Changed · verified' };
function event(item: object, turnId = 'turn') {
  const [u] = itemUpdates('item/completed', { item, turnId, completedAtMs: Date.now() }, () => undefined, Date.now());
  if (u?.op !== 'upsert') throw new Error('Missing item');
  return u.item;
}

it.each(['direct', 'run-after'])('keeps the %s operation through a coordination note and approval, posting once', async key => {
  const post = vi.fn();
  const results = await WorkerResults.open(null, { post, read: vi.fn() });
  const journal = await OperationActivity.open(null, vi.fn());
  const worker = 'codex:worker', origin = 'coordinator';
  const op = { id: 'original', chat: origin, title: 'Review' };
  const state = { items: [] as ChatItem[], turn: 'running' } as ChatState;
  const emit = (item: ChatItem) => {
    state.items.push(item);
    journal.update(worker, { op: 'upsert', item }, state, false, id => results.operation(id, worker));
    results.update(worker, { op: 'upsert', item }, state, false);
  };
  const queue = key === 'direct' ? undefined : { after: ['dependency'], mode: 'all' as const };
  let prompt = '';
  await results.deliver(origin, queue ? null : worker, task, async text => { prompt = text; return worker; }, key, undefined, queue, op);
  emit(event(user(prompt, 'local-worker')));
  emit(event({ type: 'commandExecution', id: 'check', command: 'npm test', status: 'completed', exitCode: 0 }));
  emit(event(user(note, 'local-note')));
  expect(results.assignments()[0]?.working).toBe(true);
  expect(results.assignments()[0]?.superseded).toBeUndefined();
  expect(journal.request(worker)).toEqual({ ...op, via: key });
  const approval: ChatItem = { kind: 'approval', id: 'approval', at: Date.now(), title: 'Allow?', detail: '',
    status: 'pending', toolItemId: null, alwaysLabel: null };
  emit(approval);
  await results.flush();
  expect(results.outcome(key)).toBe('permission');
  expect(post).not.toHaveBeenCalled();
  approval.status = 'allowed';
  emit(event(final));
  state.turn = 'idle';
  for (let i = 0; i < 2; i++) results.update(worker, { op: 'meta', patch: { turn: 'idle' } }, state, false);
  await results.flush();
  expect(post).toHaveBeenCalledExactlyOnceWith(origin, worker, key, 'finished', final.text);
  expect(results.assignments()[0]).toMatchObject({ id: key, evidence: { outcome: { kind: 'verified' } } });
});

it('requires a same-turn agent note and final, and keeps interruption and verification separate', () => {
  const first = event(user(markSubmission(task, 'job'), 'local-job'));
  const steer = event(user(note, 'local-note'));
  const read = (...tail: ChatItem[]) => workerResult({ items: [first, ...tail], turn: 'idle' }, 'job');
  for (const boundary of [
    event(user('A different task', 'local-owner')), event(user(note, 'local-other'), 'next'),
    event(user(markSubmission(note, 'other'), 'local-task')), event(user(note, 'external')),
    event(user(markBrief('Next job', { from: 'orchestrator' }), 'local-other')),
  ]) expect(read(boundary, event(final))).toEqual({ outcome: 'unknown' });
  expect(read(steer, event(user(markSubmission(task, 'job'), 'local-copy'), 'next'), event(final, 'next'))).toEqual({ outcome: 'unknown' });
  expect(workerResult({ items: [first, steer, event(final)], turn: 'idle' }, 'job', false, false, first.at + 2000)).toEqual({ outcome: 'unknown' });
  expect(read(steer, event(final, 'next'))).toEqual({ outcome: 'unknown' });
  expect(read(steer, event({ ...final, phase: 'commentary' }))).toBeNull();
  expect(read(steer, event(final))).toMatchObject({ outcome: 'finished', evidence: { outcome: { kind: 'unverified' } } });
  const idle = { items: [first, steer], turn: 'idle' as const };
  expect(workerResult(idle, 'job', true)).toEqual({ outcome: 'interrupted' });
  expect(workerResult(idle, 'job', false, true)).toEqual({ outcome: 'stopped' });
});
