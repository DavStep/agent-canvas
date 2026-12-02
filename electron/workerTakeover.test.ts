import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { continuePrompt } from '../shared/interruption.ts';
import { RunScheduler } from '../server/runs/scheduler.ts';
import { evaluate } from '../server/runs/evaluate.ts';
import { LimitResets, resetRunKey } from '../server/limitResets.ts';
import { session } from '../web/src/testSession.ts';
import { fixture, interruption, sourceId } from './workerTakeover.fixture.ts';

const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true }); });
const at = interruption.at;
const replacement = 'codex:replacement';

it('refuses a stale preview, another app, pending questions and permissions, and an unavailable provider', async () => {
  const { deps, handlers, cards, state, store } = await fixture();
  const preview = () => handlers.previewTakeover(sourceId, at);
  const p = await preview();
  state.plan = [{ step: 'Run a different check', status: 'pending' }];
  await expect(handlers.confirmTakeover(sourceId, at, p.digest)).rejects.toThrow(/changed/);
  deps.locallyControlled.mockReturnValueOnce(false);
  await expect(preview()).rejects.toThrow(/locally/);
  deps.busy.mockReturnValueOnce(true);
  await expect(preview()).rejects.toThrow(/decision/);
  cards.get(sourceId)!.owner = 'elsewhere';
  await expect(preview()).rejects.toThrow(/locally/);
  cards.get(sourceId)!.owner = 'here';
  for (const item of [
    { kind: 'question', id: 'secret', at: 4, questions: [], status: 'pending', answers: null },
    { kind: 'approval', id: 'allow', at: 4, toolItemId: null, title: 'Permit?', detail: '', alwaysLabel: null, status: 'pending' },
  ] as const) {
    state.items.push({ ...item } as typeof state.items[number]);
    await expect(preview()).rejects.toThrow(/owner decision/);
    state.items.pop();
  }
  deps.available.mockRejectedValueOnce(new Error('Codex signed out'));
  await expect(preview()).rejects.toThrow('signed out');
  await expect(handlers.previewTakeover(sourceId, at + 1)).rejects.toThrow(/changed/);
  expect(store.runs()).toHaveLength(0);
});

it('previews attributed bounded history and excludes attachment data, permissions, secret answers and command arguments', async () => {
  const { deps, state, handlers } = await fixture();
  state.hasOlder = true;
  state.mode = 'plan';
  deps.original.mockResolvedValue('@"\/private/attachment"\n\nKeep the API stable.');
  state.items.push(
    { kind: 'question', id: 'q', questions: [], status: 'answered', at: 4, answers: { secret: 'private-value' } },
    { kind: 'user', id: 'q-response', images: [], text: 'private-value', at: 5, questionAnswers: { secret: 'private-value' } },
    { kind: 'tool', id: 'cmd', name: 'Bash', tool: 'command', target: 'curl private-url', output: 'private-output', status: 'failed', exitCode: 1, at: 6, diffs: [] },
    { kind: 'reasoning', id: 'think', text: 'private-thought', durationMs: 1, streaming: false, at: 7 },
    { kind: 'assistant', id: 'partial', text: 'x'.repeat(100000), streaming: false, at: 8 },
  );
  const p = await handlers.previewTakeover(sourceId, at);
  expect(p).toMatchObject({ mode: 'read-only', safety: 'strict' });
  expect(p.prompt).toContain('Keep the API stable.');
  expect(p.prompt).toContain('curl (failed, exit 1)');
  expect(p.prompt).not.toMatch(/private|allowAlways/);
  expect(p.prompt.length).toBeLessThan(15000);
});

it('recovers delayed acceptance on the recorded native thread after a crash, preserving the QA identity and chain', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ac-takeover-'));
  dirs.push(dir);
  const file = path.join(dir, 'runs.json');
  const first = await fixture(file);
  const qa = first.store.queue({ target: {kind:'session', id:'qa'}, after: [sourceId, 'lint'], mode: 'all', handOff: true, prompt: 'Check migration', by:'owner' });
  const down = first.store.queue({ target: {kind:'session', id:'ship'}, after:['qa'], prompt:'Package', by:'owner' });
  const p = await first.handlers.previewTakeover(sourceId, at);
  await Promise.all(Array.from({ length: 5 }, () => first.handlers.confirmTakeover(sourceId, at, p.digest)));
  const [op] = first.store.takeovers();
  expect(first.store.takeovers()).toHaveLength(1);
  await first.store.markStarting(op!.run);
  await first.store.bindCandidate(op!.run, replacement);
  await first.store.submitting(op!.run, replacement);
  expect(first.store.run(qa.id)?.after).toEqual([sourceId, 'lint']);
  const { store, deps, handlers, cards } = await fixture(file);
  const sent: string[] = [];
  const scheduler = new RunScheduler({ store, now: () => 20000, sessions: () => [...cards.values()],
    launch: async (run, text) => { sent.push(text); return run.target.kind === 'session' ? run.target.id : 'unexpected'; } });
  try {
    cards.set(sourceId, session({ id: sourceId, lastAnswer: 'Late old answer', stateSince: 19000 }));
    cards.set('lint', session({ id:'lint', lastAnswer: 'Lint passed', stateSince: 18000 }));
    cards.set(replacement, session({ id: replacement, provider:'codex', folder:'app', stateSince: 16000 }));
    scheduler.tick();
    await expect(handlers.retryTakeover(sourceId, at)).rejects.toThrow(/not confirmed/);
    expect(() => store.apply({ type:'retryRun', id: op!.run }, 'owner')).toThrow();
    expect(() => store.apply({ type:'cancelRun', id: op!.run }, 'agent')).toThrow();
    expect(sent).toEqual([]);
    deps.accepted.mockResolvedValue(true);
    await Promise.all([handlers.retryTakeover(sourceId, at), handlers.retryTakeover(sourceId, at)]);
    expect(deps.accepted).toHaveBeenCalledWith(replacement, op!.run);
    expect(store.run(qa.id)).toMatchObject({ after: [replacement, 'lint'], mode:'all', handOff:true, state:'waiting' });
    cards.get(replacement)!.state = 'needs_you';
    cards.get(replacement)!.need = 'interrupted';
    scheduler.tick();
    expect(sent).toEqual([]);
    Object.assign(cards.get(replacement)!, { state:'idle', need:null, rawStatus:'completed', lastAnswer:'Migration verified' });
    store.setHold(qa.id, { status:'waiting', reason:'Owner review' });
    scheduler.tick();
    expect(sent).toEqual([]);
    store.setHold(qa.id, null);
    scheduler.tick();
    await vi.waitFor(() => expect(store.run(qa.id)?.state).toBe('started'));
    scheduler.tick();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/Check migration[\s\S]*Migration verified[\s\S]*Lint passed/);
    expect(sent[0]).not.toContain('Late old answer');
    expect(store.run(down.id)).toMatchObject({ state:'waiting', after:['qa'] });
  } finally { await scheduler.stop(); }
  const reopened = await fixture(file);
  expect(reopened.store.takeoverFor(sourceId, at)?.target).toBe(replacement);
  await reopened.handlers.confirmTakeover(sourceId, at, p.digest);
  expect(reopened.store.run(qa.id)?.state).toBe('started');
  expect(reopened.store.takeovers()).toHaveLength(1);
});

it('keeps addressed prompts, any joins, already-starting work and reset suppression distinct', async () => {
  const { store, handlers, cards } = await fixture();
  const other = session({ id:'other', stateSince:20000 });
  const any = store.queue({ target:{ kind:'session', id:'qa' }, after:[sourceId, other.id], mode:'any', prompt:'QA', by:'owner' });
  const addressed = store.queue({ target:{ kind:'session', id:sourceId }, after:[], message:true, prompt:'A note for Claude', by:'owner' });
  const sending = store.queue({ target:{ kind:'session', id:'sending' }, after:[sourceId], prompt:'Earlier QA', by:'owner' });
  await store.markStarting(sending.id);
  const reset = store.queue({ target:{ kind:'session', id:sourceId }, after:[], prompt:'Continue', by:'owner', requestKey:resetRunKey(sourceId, at) });
  const p = await handlers.previewTakeover(sourceId, at);
  expect(p.waits.map(w => w.id)).toEqual([any.id]);
  await handlers.confirmTakeover(sourceId, at, p.digest);
  expect(store.run(reset.id)).toBeUndefined();
  const op = store.takeoverFor(sourceId, at)!;
  const later = store.queue({ target:{kind:'session', id:'late-qa'}, after:[sourceId], prompt:'Check UI', by:'owner' });
  const queue = vi.fn();
  const resets = new LimitResets({ now: () => 20000, choice: () => 'continue', notify: vi.fn(), queue, superseded: (id, time) => !!store.takeoverFor(id, time) });
  const source = cards.get(sourceId)!;
  resets.update([{ ...source, interruption:{...interruption, resetsAt:30000} }]);
  resets.update([{ ...source, interruption:{...interruption, resetsAt:10000} }]);
  expect(queue).not.toHaveBeenCalled();
  expect(evaluate({ runs:store.runs(), takeovers:store.takeovers(), sessions:[...cards.values(), other], maxRunning:{}, now:22000 }).ready).toContain(any.id);
  await store.bindCandidate(op.run, replacement);
  await store.submitting(op.run, replacement);
  await store.markStarted(op.run, replacement);
  expect(store.run(any.id)).toMatchObject({ after:[replacement, other.id], mode:'any' });
  expect(store.run(later.id)?.after).toEqual([replacement]);
  expect(store.run(sending.id)?.after).toEqual([sourceId]);
  expect(store.run(addressed.id)?.target).toEqual({kind:'session', id:sourceId});
});

it('holds a legacy Claude continuation for the owner and preserves an explicitly edited reset', async () => {
  const { store, handlers } = await fixture();
  const target = { kind: 'session' as const, id: sourceId };
  const legacy = store.queue({ target, after: [], by: 'owner', prompt: continuePrompt(interruption) });
  await expect(handlers.previewTakeover(sourceId, at)).rejects.toThrow(/continuation queued or starting/);
  store.apply({ type: 'cancelRun', id: legacy.id }, 'owner');
  const reset = store.queue({ target, after: [], by: 'owner', prompt: continuePrompt(interruption), requestKey: resetRunKey(sourceId, at) });
  const prompt = 'Review this follow-up on the original Claude thread.';
  store.apply({ type: 'editRun', id: reset.id, prompt }, 'owner');
  const preview = await handlers.previewTakeover(sourceId, at);
  await handlers.confirmTakeover(sourceId, at, preview.digest);
  expect(store.run(reset.id)).toMatchObject({ state: 'waiting', target, prompt });
});

it('rechecks delayed native history on discovery without polling an unchanged candidate', async () => {
  const { cards, store, service, handlers, deps } = await fixture();
  const p = await handlers.previewTakeover(sourceId, at);
  await handlers.confirmTakeover(sourceId, at, p.digest);
  const op = store.takeoverFor(sourceId, at)!;
  await store.markStarting(op.run);
  await store.bindCandidate(op.run, replacement);
  await store.submitting(op.run, replacement);
  await store.markFailed(op.run, 'Connection lost');
  service.recover();
  service.recover();
  expect(deps.accepted).toHaveBeenCalledTimes(1);
  deps.accepted.mockResolvedValue(true);
  cards.set(replacement, session({ id:replacement, provider:'codex', state:'working', stateSince:11000 }));
  service.recover();
  await vi.waitFor(() => expect(store.takeoverFor(sourceId, at)?.target).toBe(replacement));
  expect(deps.accepted).toHaveBeenCalledTimes(2);
  expect(store.runs()).toHaveLength(1);
});

it('keeps an unacknowledged allocation unresolved after restart without a second thread/start', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ac-allocation-'));
  dirs.push(dir);
  const file = path.join(dir, 'runs.json');
  const first = await fixture(file);
  const p = await first.handlers.previewTakeover(sourceId, at);
  await first.handlers.confirmTakeover(sourceId, at, p.digest);
  const op = first.store.takeoverFor(sourceId, at)!;
  await first.store.markStarting(op.run);
  await first.store.allocating(op.run, true);
  const again = await fixture(file);
  await expect(again.service.retry(sourceId, at)).rejects.toThrow(/before submission/);
  await again.handlers.confirmTakeover(sourceId, at, p.digest);
  expect(again.store.run(op.run)?.state).toBe('failed');
  expect(again.service.decorate(again.cards.get(sourceId)!).takeover).toMatchObject({allocating:true, sent:false});
  again.store.apply({type:'cancelRun', id:op.run}, 'owner');
  await again.store.flush();
  expect(again.store.takeovers()).toHaveLength(0);
});

it('retains the project capacity limit and retries a known pre-submission failure under the original approval', async () => {
  const { store, handlers, service, deps, cards } = await fixture();
  const p = await handlers.previewTakeover(sourceId, at);
  await handlers.confirmTakeover(sourceId, at, p.digest);
  const op = store.takeoverFor(sourceId, at)!;
  store.apply({ type: 'setMaxRunning', folder: 'app', max: 1 }, 'owner');
  cards.set('busy', session({ id: 'busy', folder: 'app', state: 'working' }));
  const ready = () => evaluate({ runs: store.runs(), takeovers: store.takeovers(), sessions: [...cards.values()], maxRunning: store.maxRunning(), now: 30000 }).ready;
  expect(ready()).not.toContain(op.run);
  cards.delete('busy');
  expect(ready()).toContain(op.run);
  await store.markStarting(op.run);
  await store.markFailed(op.run, 'Codex is unavailable');
  deps.available.mockRejectedValueOnce(new Error('Codex is unavailable'));
  await expect(handlers.retryTakeover(sourceId, at)).rejects.toThrow(/unavailable/);
  await Promise.all([service.retry(sourceId, at), service.retry(sourceId, at)]);
  expect(store.takeovers()).toHaveLength(1);
  expect(store.run(op.run)).toMatchObject({ state: 'waiting', prompt: p.prompt });
});

it('leaves every wait intact on a cycle and reconciles when the conflicting edge is removed', async () => {
  const { store, handlers } = await fixture();
  const qa = store.queue({ target:{kind:'session', id:'qa'}, after:[sourceId], prompt:'Review', by:'owner' });
  const second = store.queue({ target:{kind:'session', id:'second'}, after:[sourceId], prompt:'Check', by:'owner' });
  const p = await handlers.previewTakeover(sourceId, at);
  await handlers.confirmTakeover(sourceId, at, p.digest);
  const op = store.takeoverFor(sourceId, at)!;
  await store.bindCandidate(op.run, replacement);
  await store.submitting(op.run, replacement);
  const conflict = store.queue({ target:{kind:'session', id:replacement}, after:['second'], prompt:'Later', by:'owner' });
  expect(() => store.markStarted(op.run, replacement)).toThrow(/loop/);
  expect([qa, second].map(r => store.run(r.id)?.after)).toEqual([[sourceId], [sourceId]]);
  store.apply({ type:'cancelRun', id:conflict.id }, 'owner');
  await store.markStarted(op.run, replacement);
  expect([qa, second].map(r => store.run(r.id)?.after)).toEqual([[replacement], [replacement]]);
});
