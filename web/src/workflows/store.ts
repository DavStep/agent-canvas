// The workflow runs as the main process pushes them (shared/workflows.ts): one subscription for the
// whole page, read by each step's card row and by Settings → Workflows. No timer of its own.
import { useSyncExternalStore } from 'react';
import type { WorkflowRunOp, WorkflowRunView, WorkflowState, WorkflowStepView } from '../../../shared/workflows.ts';
import { workflows } from '../bridge.ts';

const EMPTY: WorkflowState = { runs: [] };
let state: WorkflowState = EMPTY;
let off: (() => void) | null = null;
const listeners = new Set<() => void>();
/** Each card's step, worked out once per state. */
let byCard = new Map<string, { run: WorkflowRunView; step: WorkflowStepView }>();

const bridge = () => (typeof window === 'undefined' ? undefined : window.canvas);

function set(next: WorkflowState): void {
  state = next;
  byCard = new Map();
  for (const run of next.runs) for (const step of run.steps) if (step.node) byCard.set(step.node, { run, step });
  for (const cb of [...listeners]) cb();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  off ??= bridge()?.onWorkflows?.(set) ?? null;
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && off) { off(); off = null; }
  };
}

export function useWorkflowRuns(): WorkflowRunView[] {
  return useSyncExternalStore(subscribe, () => state.runs, () => EMPTY.runs);
}

/** All steps for zone layout, indexed once in set() alongside their runs. */
export function useWorkflowSteps() {
  return useSyncExternalStore(subscribe, () => byCard, () => byCard);
}

/** The workflow step a card stands for (its planned card or its session), or null. */
export function useWorkflowStep(cardId: string): { run: WorkflowRunView; step: WorkflowStepView } | null {
  return useSyncExternalStore(subscribe, () => byCard.get(cardId) ?? null, () => null);
}

/** The owner's action on a run; its refusal comes back as the reason. */
export async function runAction(op: WorkflowRunOp): Promise<void> {
  await workflows(op);
}

/** For tests: the state as if main had pushed it. */
export function setWorkflowStateForTest(next: WorkflowState): void { set(next); }
