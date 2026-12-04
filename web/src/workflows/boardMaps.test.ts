import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { PlanStore } from '../../../server/plans/store.ts';
import { demoSnapshot } from '../../../server/demo.ts';
import type { BoardPlan } from '../../../shared/plans.ts';
import type { RunView } from '../../../shared/runs.ts';
import type { WorkflowRunView } from '../../../shared/workflows.ts';
import { boardMaps } from './boardMaps.ts';

function board() {
  const s = demoSnapshot(Date.now());
  s.projectChats = { '/fixture/garden-dashboard': 'coordinator' };
  s.sessions = []; s.plans = []; s.runs = [];
  return s;
}
function queued(id: string, after: string[] = []): RunView {
  return { id, node: 'plan:' + id, by: 'orchestrator', returnTo: 'coordinator', folder: 'garden-dashboard',
    target: { kind: 'new', cwd: '/fixture/garden-dashboard', title: id, provider: 'codex', model: null, effort: null, mode: null },
    edges: after.map(from => ({ from, state: 'pending' })), mode: 'any', prompt: '', createdAt: 10, status: 'waiting',
    reason: 'Waiting for a worker', handOff: false };
}

it('keeps a queued handoff and its any-join identifiable when it becomes a marked worker submission', () => {
  const s = board();
  s.runs = [queued('tests'), queued('package'), queued('check', ['plan:tests', 'plan:package'])];
  const maps = () => boardMaps(s, s.layout, []);
  expect(maps()).toHaveLength(1);
  const entries = () => maps()[0]!.history!;
  expect(maps()[0]!.title).toBe('Assignments and history');
  const map = entries()[0]!;
  expect(map.zone).toBe('folder:garden-dashboard');
  const check = { id: 'check', after: ['tests', 'package'], mode: 'any' };
  expect(map.steps.find(s => s.id === 'check')).toMatchObject({ ...check, chat: 'plan:check', state: 'Waiting' });
  s.workerAssignments = [{ id: 'check', origin: 'coordinator', at: 20, worker: 'worker', title: 'Test results', outcome: 'permission',
    queue: { mode: 'any', after: ['plan:tests', 'plan:package'] } }];
  expect(entries()[0]!.steps.filter(st => st.id === 'check')).toMatchObject([{ ...check, chat: 'worker', state: 'Needs you' }]);
  s.runs.pop();
  s.workerAssignments[0]!.outcome = 'finished';
  expect(entries()[0]).toMatchObject({ id: map.id, steps: expect.arrayContaining([expect.objectContaining({ ...check, state: 'Done' })]) });
});

it('follows stored plan queue links through alias resolution, retirement and reload without inventing a dependency', async () => {
  const s = board(), now = Date.now();
  const plan: BoardPlan = { title: 'Release', owner: 'coordinator', createdAt: now, updatedAt: now, steps: [
    { id: 'a', title: 'Audit', chat: 'plan:tests' }, { id: 'b', title: 'Pack', chat: 'plan:package' },
    { id: 'c', title: 'Write notes' }] };
  const dir = await mkdtemp(path.join(tmpdir(), 'workflow-plan-'));
  try {
    const file = path.join(dir, 'plans.json');
    const store = await PlanStore.load(file);
    store.put(plan);
    const runs = [{ id: 'tests', mode: 'all' as const, after: [] }, { id: 'package', mode: 'any' as const, after: ['plan:tests', 'external'] }];
    store.resolve(id => id.replace('plan:', 'chat:'), runs);
    await store.flush();
    s.plans = [...(await PlanStore.load(file)).all()];
    const diagrams = boardMaps(s, s.layout, []);
    expect(diagrams[0]!.steps).toMatchObject([{ id: 'a', after: [] },
      { id: 'b', after: ['a'], external: ['Upstream chat'], mode: 'any' }, { id: 'c', after: [] }]);
    expect(diagrams[0]!.id).toBe('plan:coordinator:' + now);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('shows a single workflow for an exact plan mirror and retains separately recorded work', () => {
  const s = board();
  s.plans = [{ title: 'Release', owner: 'coordinator', updatedAt: 2, createdAt: 1, steps: [{ id: 'a', title: 'Verify', chat: 'worker' }] }];
  const flow: WorkflowRunView = { id: 'run', name: 'Release', task: '', folder: '/fixture/garden-dashboard', workflowId: 'release',
    by: 'owner', createdAt: 1, reason: 'Tests failed', status: 'blocked', steps: [{ id: 'test', title: 'Verify',
      node: 'worker', index: 0, state: 'failed', reason: 'Tests failed', review: false, after: [], provider: 'codex', safety: 'auto', actions: ['retry'] }] };
  const maps = () => boardMaps(s, s.layout, [flow]);
  expect(maps().map(m => m.kind)).toEqual(['Workflow']);
  expect(maps()[0]!.steps[0]).toMatchObject({ id: 'test', state: 'Failed', detail: 'Tests failed' });
  s.plans[0]!.steps.push({ id: 'b', title: 'Draft announcement' });
  expect(maps().map(m => m.kind)).toEqual(['Workflow', 'Linked plan']);
  s.workerAssignments = [{ id: 'later', origin: 'coordinator', worker: 'worker', at: 8000, outcome: 'finished' }];
  expect(maps().at(-1)?.history?.[0]?.steps[0]?.id).toBe('later');
});

it('locates a canvas-agent plan on its project before its queued worker starts', () => {
  const s = board();
  s.runs = [queued('verify')];
  s.plans = [{ owner: 'canvas-agent', title: 'Check candidate', createdAt: 1, updatedAt: 1, steps: [
    { id: '1', title: 'Verify', chat: 'plan:verify' },
  ] }];
  const maps = boardMaps(s, s.layout, []);
  expect(maps).toHaveLength(1);
  expect(maps[0]).toMatchObject({ kind: 'Linked plan', zone: 'folder:garden-dashboard', done: 0,
    steps: [{ chat: 'plan:verify', planStatus: 'pending', state: 'Waiting' }] });
});

it('retains a mirrored finished step’s required release outcome and pending owner check', () => {
  const s = board(), now = s.generatedAt;
  s.sessions = [{ ...demoSnapshot(now).sessions[0]!, id: 'install', name: 'Ship', state: 'idle', stateSince: now, lastPromptAt: now,
    outcome: { kind: 'verified', declared: true } }];
  s.plans = [{ owner: 'coordinator', title: 'Deployment', createdAt: now, updatedAt: now, steps: [
    { id: '1', title: 'Install the release', chat: 'install' },
  ] }];
  const flow: WorkflowRunView = { id: 'deployment', workflowId: 'deployment', name: 'Deployment', task: '', by: 'owner',
    folder: '/fixture/garden-dashboard', createdAt: now, status: 'done', reason: '', steps: [{ id: 'install', title: 'Install the release',
      node: 'install', index: 0, state: 'done', reason: '', after: [], safety: 'auto', provider: 'codex', review: false, actions: [] }] };
  expect(boardMaps(s, s.layout, [flow])[0]!.steps[0]).toMatchObject({ planStatus: 'needs_you', state: 'Needs check' });
});

it('sizes unlinked operations and feature work using board kinds, including owner overrides', () => {
  const s = board();
  s.sessions = [{ ...demoSnapshot(s.generatedAt).sessions[0]!, id: 'release', chatKind: 'infra' }];
  s.plans = [{ title: 'Plan', owner: 'coordinator', createdAt: 1, updatedAt: 1, steps: [
    { id: 'ship', title: 'Publish candidate', chat: 'release' }, { id: 'update', title: 'Update app' }, { id: 'feature', title: 'Build a release picker' },
  ] }];
  const steps = (kinds?: Record<string, 'task' | 'infra'>) => boardMaps(s, s.layout, [], kinds)[0]!.steps.map(st => st.chatKind);
  expect(steps()).toEqual(['infra', 'infra', 'task']);
  expect(steps({ release: 'task' })).toEqual(['task', 'infra', 'task']);
});

it('keeps a direct request in place as its plan, receipts and workflow arrive, and separates an unrelated request to the same worker', () => {
  const s = board(), root = { id: 'message-A', chat: 'coordinator', title: 'Release the update' };
  s.operationRequests = [{ ...root, at: 2, state: 'active', word: 'Working', activity: 'Checking rollout' }];
  const id = boardMaps(s, s.layout, [])[0]!.id;
  s.workerAssignments = [{ id: 'one', origin: root.chat, worker: 'worker', at: 3, operation: root, working: true, outcome: 'pending' },
    { id: 'two', origin: root.chat, worker: 'worker', at: 9, operation: { ...root, id: 'message-B' }, outcome: 'permission' }];
  s.plans = [{ owner: root.chat, operation: root, createdAt: 2, updatedAt: 4, title: 'Release plan',
    steps: [{ id: 'verify', title: 'Verify', chat: 'worker', assignmentId: 'one' }] }];
  const flow: WorkflowRunView = { id: 'flow', operation: root, workflowId: 'release', name: 'Release pipeline', task: '', by: 'orchestrator',
    createdAt: 2, folder: '/fixture/garden-dashboard', status: 'review', reason: 'Review candidate',
    steps: [{ id: 'verify', queueId: 'one', title: 'Verify', node: 'worker', index: 0, state: 'review', reason: 'Review candidate',
      review: true, after: [], provider: 'codex', safety: 'auto', actions: ['approve'] }] };
  const maps = boardMaps(s, s.layout, [flow]);
  expect(maps.map(m => m.id)).toEqual([id, 'request:message-B']);
  expect(maps[0]).toMatchObject({ title: 'Release pipeline', steps: [{ id: 'verify', state: 'Review needed' }] });
  expect(maps[1]?.steps).toMatchObject([{ id: 'two', state: 'Needs you' }]);
});

it('recognizes launch evidence for indirect requests, including a main assignment under a generic turn', () => {
  const s = board(), root = { id: 'generic', title: 'Go ahead', chat: 'coordinator' };
  s.operationRequests = [{ ...root, at: 3, state: 'active', word: 'Working' }];
  const maps = () => boardMaps(s, s.layout, []);
  expect(maps()).toEqual([]);
  s.workerAssignments = [{ operation: root, id: 'post', at: 4, origin: root.chat, worker: 'announcer',
    title: 'Post the update to Discord', outcome: 'pending', working: true }];
  expect(maps()).toMatchObject([{ id: 'request:generic', title: 'Post the update to Discord', steps: [{ id: 'post' }] }]);
  s.workerAssignments[0]!.title = 'Prepare slides';
  s.workerAssignments[0]!.operation = { ...root, boardAction: 'Open the community livestream' };
  expect(maps()).toMatchObject([{ id: 'request:generic', title: 'Open the community livestream' }]);
  s.workerAssignments = [];
  s.operationRequests[0]!.mainAction = 'discord';
  expect(maps()).toMatchObject([{ id: 'request:generic', title: 'Post to Discord' }]);
  s.operationRequests[0]!.state = 'done';
  expect(maps()).toMatchObject([{ kind: 'History', history: [{ id: 'request:generic', title: 'Post to Discord' }] }]);
});

it('applies the same boundary to working sessions discovered outside the request ledger', () => {
  const s = board(), base = demoSnapshot(s.generatedAt).sessions[0]!;
  s.sessions = ['Inspect GitHub Actions logs', 'Start GitHub CI/CD'].map((lastPrompt, i) => ({
    ...base, id: 'external-' + i, lastPrompt, lastPromptAt: 12, state: 'working', cwd: '/fixture/garden-dashboard', folder: 'garden-dashboard',
  }));
  expect(boardMaps(s, s.layout, [])).toMatchObject([{ title: 'Start GitHub CI/CD', steps: [{ chat: 'external-1' }] }]);
});
