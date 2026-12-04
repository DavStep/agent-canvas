import { planId, type QueuedRun, type RunView } from '../../shared/runs.ts';
import type { SessionView } from '../../shared/types.ts';
import type { WorkerTakeover } from '../../shared/takeover.ts';

export function failedStart(run: QueuedRun, runs: readonly QueuedRun[], transfers: readonly WorkerTakeover[], session?: SessionView): NonNullable<RunView['failure']> {
  const target = run.target.kind === 'session' ? run.target.id : null;
  const reset = !!target && !!run.requestKey?.startsWith(`limit-reset:${target}:`);
  const managed = !!run.workflow || transfers.some(t => t.run === run.id || t.waits.includes(run.id));
  const dependent = runs.some(r => r.id !== run.id && r.state !== 'started' &&
    (r.after.includes(planId(run.id)) || (target !== null && r.after.includes(target))));
  return {
    attempt: run.failureAttempt ?? 0, reset,
    continued: reset && (session?.lastPromptAt ?? 0) > run.createdAt,
    canRetry: !managed && !reset,
    canDismiss: !managed && !dependent && !run.board && !run.after.length && target !== null,
  };
}
