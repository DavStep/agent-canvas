import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { markBrief } from '../../shared/brief.ts';
import { operationTitle } from '../../shared/operations.ts';
import { PLAN_FOLD_MS, PLAN_HIDE_MS, planPhase, planText, planView, type BoardPlan } from '../../shared/plans.ts';
import type { WorkerAssignment } from '../../shared/types.ts';
import { session } from '../../web/src/testSession.ts';
import { boardInfraTasks } from '../../web/src/canvas/boardInfraTasks.ts';
import { boardPlanViews, chatPlan } from '../../web/src/plans/boardPlans.ts';
import { WorkerResults } from '../agent/workerResults.ts';
import { verificationNotice } from '../chatNotes.ts';
import { PlanStore } from './store.ts';

const now = Date.now();
const plan: BoardPlan = { owner: 'owner', title: 'Publish changes', createdAt: now - 5000, updatedAt: now, steps: [
  { id: '1', title: 'Verify the combined changes and cross-project permissions on dev', chat: 'checker', assignmentId: 'check' },
  { id: '2', title: 'Release the new version on GitHub with a verified Mac DMG', chat: 'publisher',
    queue: { id: 'run-release', after: ['checker'], mode: 'all' } },
] };
const prompt = markBrief('Summary: Recheck the combined local dev revision for release. The last review still shows Needs check.', { from: 'orchestrator' });
const checked = { kind: 'verified', declared: true } as const;
const released = { ...checked, where: { at: 'released', version: 'v1.2.3' } } as const;
const sessions = [
  session({ id: 'checker', name: 'Earlier work', chatKind: 'infra', lastPrompt: prompt, stateSince: now, outcome: checked }),
  session({ id: 'publisher', name: 'Publish the app', chatKind: 'infra', stateSince: now, outcome: released }),
];

it('settles a saved check and queued release in both views, tool readback and badges on every load', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'release-check-'));
  try {
    const plans = path.join(dir, 'plans.json'), results = path.join(dir, 'results.json');
    const base = { origin: plan.owner, at: now - 3000, outcome: 'finished', sent: true, delivered: true };
    const deliveries = [
      { ...base, key: 'check', worker: 'checker', title: operationTitle(prompt), evidence: { completedAt: now - 2000, outcome: checked } },
      { ...base, key: 'run-release', worker: 'publisher', title: 'Publish the DMG', evidence: { completedAt: now - 1000, outcome: released } },
    ];
    await writeFile(plans, JSON.stringify({ version: 1, plans: [plan] }));
    await writeFile(results, JSON.stringify({ deliveries }));
    const deps = { read: vi.fn(), post: vi.fn(), changed: vi.fn() };
    for (let load = 0; load < 2; load++) {
      const store = await PlanStore.load(plans);
      const receipts = await WorkerResults.open(results, deps);
      await receipts.recover();
      const ctx = { sessions, plans: store.all(), workerAssignments: receipts.assignments() };
      const view = chatPlan(ctx, plan.owner)!;
      const board = boardPlanViews(ctx, now);
      expect(board.get(plan.owner)).toEqual(view);
      expect(view).toMatchObject({ done: 2, total: 2, settledAt: now, status: 'done' });
      expect(view.steps.map(s => s.word)).toEqual(['Done', 'Released v1.2.3']);
      expect(planText(view)).toContain('2 of 2 done');
      expect(verificationNotice(plan, ctx.workerAssignments[0])).toBeUndefined();
      expect(boardInfraTasks(sessions, board, new Map(), new Map(), true).get('checker')).toMatchObject({ folded: true, result: { status: 'done' } });
      expect(planPhase(view, now + PLAN_FOLD_MS).phase).toBe('folded');
      expect(planPhase(view, now + PLAN_HIDE_MS).phase).toBe('gone');
      expect(chatPlan(ctx, plan.owner)?.settledAt).toBe(now);
      expect(store.get(plan.owner)).toEqual(plan);
    }
    for (const fn of Object.values(deps)) expect(fn).not.toHaveBeenCalled();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('does not borrow another attempt’s evidence or drop explicit stages from a worker brief', () => {
  const receipt = { id: 'check', worker: 'checker', origin: plan.owner, title: operationTitle(prompt), at: now - 3000,
    outcome: 'finished' as const, evidence: { completedAt: now, outcome: checked } };
  const read = (patch: Partial<WorkerAssignment>) => planView(plan, {
    sessions, workerAssignments: [{ ...receipt, id: 'different' }, { ...receipt, ...patch }],
  }).steps[0]!;
  expect(read({ origin: 'other' }).word).toBe('Unconfirmed');
  expect(read({ worker: 'other' }).word).toBe('Unconfirmed');
  expect(read({ attemptId: 'retry', evidence: undefined }).word).toBe('Unconfirmed');
  expect(read({ attemptId: 'retry', evidence: { completedAt: now, outcome: { kind: 'unverified', declared: true } } }).detail).toContain('No passing check');
  expect(read({ outcome: 'blocked' }).status).toBe('blocked');
  expect(read({ evidence: { ...receipt.evidence, report: { status: 'failed', word: 'Tests failed' } } }).status).toBe('failed');
  expect(read({ title: 'Install on this Mac' }).word).toBe('Activation unconfirmed');
  for (const title of ['Release the build', 'Publish on GitHub', 'Merge to main']) {
    expect(read({ title }).word, title).toBe('Needs check');
  }
});
