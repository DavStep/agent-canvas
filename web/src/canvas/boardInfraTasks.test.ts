import { expect, it } from 'vitest';
import { session } from '../testSession.ts';
import { boardInfraTasks } from './boardInfraTasks.ts';
import type { CardWait } from '../links/links.ts';
import type { WorkflowStepView } from '../../../shared/workflows.ts';

it('never folds queued, waiting, failed or review steps on a previous successful result', () => {
  const s = session({ id: 'verify', name: 'Verify', chatKind: 'infra', lastAnswer: 'Tests passed.' });
  const fold = (wait?: CardWait, step?: WorkflowStepView) => boardInfraTasks([s], new Map(),
    new Map(wait ? [[s.id, wait]] : []), new Map(step ? [[s.id, { step }]] : []), true).get(s.id)?.folded;
  expect(fold()).toBe(true);
  const wait: CardWait = { runId: 'r', kind: 'wait', status: 'waiting', prompt: '', reason: '', pendingSources: 1, blocked: false };
  expect(fold(wait)).toBe(false);
  expect(fold({ ...wait, kind: 'message', status: 'queued' })).toBe(false);
  const step: WorkflowStepView = { id: 'verify', title: 'Verify', index: 0, state: 'review', reason: '', node: s.id, review: true,
    after: [], provider: 'codex', safety: 'auto', actions: ['approve'] };
  expect(fold(undefined, step)).toBe(false);
  expect(fold(undefined, { ...step, state: 'failed', actions: [] })).toBe(false);
  expect(fold(undefined, { ...step, state: 'done', actions: [] })).toBe(true);
});
