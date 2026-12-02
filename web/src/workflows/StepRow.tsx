import { HatchRule } from '../micro/HatchRule.tsx';
// A workflow step on its card (CardExtraRows): which run it belongs to and where it stands in it,
// read left to right like the cards. The question the row answers is "what is this card part of,
// and does the run need me?". So it is quiet (the workflow's name, "Step 2 of 3", a dot per step)
// until a step needs the owner: a failure says why, with Retry step, Skip step and Stop run; a step
// waiting for the owner's look offers Continue. State is a dot and a word, never a side stripe.
import { useState, type MouseEvent, type PointerEvent } from 'react';
import { STEP_STATE_LABEL, type StepAction, type WorkflowRunView, type WorkflowStepView } from '../../../shared/workflows.ts';
import { errorText } from '../preview/BrowserTab.tsx';
import { runAction, useWorkflowStep } from './store.ts';

/** The tone a step's dot takes: the board's own state colours. */
export function toneOf(state: WorkflowStepView['state']): 'live' | 'needs' | 'bad' | 'done' | 'quiet' {
  switch (state) {
    case 'working': case 'starting': return 'live';
    case 'review': case 'needs_you': return 'needs';
    case 'failed': case 'interrupted': case 'blocked': return 'bad';
    case 'done': return 'done';
    default: return 'quiet';
  }
}

const ACTION_LABEL: Record<StepAction, string> = { approve: 'Continue', retry: 'Retry step', skip: 'Skip step' };

/** The dots of a run, the given step ringed. */
export function StepDots({ run, current }: { run: WorkflowRunView; current?: string }) {
  return (
    <span className="wf-dots" aria-hidden="true">
      {run.steps.map((s) => <i key={s.id} className={`wf-dot is-${toneOf(s.state)}${s.id === current ? ' is-current' : ''}${s.state === 'skipped' ? ' is-skipped' : ''}`} />)}
    </span>
  );
}

/** The owner's buttons for a step (and Stop run, unless the run shows its own), and the refusal when one is refused. */
export function StepActions({ run, step, compact = false, stop = true }: { run: WorkflowRunView; step: WorkflowStepView; compact?: boolean; stop?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = (e: MouseEvent, op: Parameters<typeof runAction>[0]) => {
    e.stopPropagation();
    setBusy(true);
    setError(null);
    runAction(op).catch((err: unknown) => setError(errorText(err))).finally(() => setBusy(false));
  };
  const keep = (e: PointerEvent) => e.stopPropagation();
  const stoppable = stop && run.status !== 'done' && run.status !== 'stopped';
  // Only a step that needs the owner shows buttons; Stop run comes with them.
  if (step.actions.length === 0) return null;
  // Continue leads when the step waits for a look; otherwise the step's own fixes, then Stop run.
  const order: StepAction[] = ['approve', 'retry', 'skip'];
  return (
    <div className={`wf-acts${compact ? ' is-compact' : ''}`} onPointerDown={keep} onClick={(e) => e.stopPropagation()}>
      {order.filter((a) => step.actions.includes(a)).map((a, i) => (
        <button key={a} type="button" className={`wf-act${i === 0 ? ' is-lead' : ''}`} disabled={busy}
          onClick={(e) => act(e, { op: a, run: run.id, step: step.id })}
          aria-label={`${ACTION_LABEL[a]}: ${step.title}`}>{ACTION_LABEL[a]}</button>
      ))}
      {stoppable && <button type="button" className="wf-act is-stop" disabled={busy} onClick={(e) => act(e, { op: 'stop', run: run.id })}
        aria-label={`Stop run: ${run.name}`}>Stop run</button>}
      {error !== null && <span className="wf-act-error" role="alert">{error}</span>}
    </div>
  );
}

/** Under a card's body: drawn only for a card that is a workflow step. */
export function WorkflowStepRow({ cardId }: { cardId: string }) {
  const found = useWorkflowStep(cardId);
  if (!found) return null;
  const { run, step } = found;
  const tone = toneOf(step.state);
  // The card's own wait chip already says why a planned step waits; the row says what only it knows.
  const says = step.state === 'failed' || step.state === 'interrupted' || step.state === 'review' ? step.reason : null;
  return (
    <div className={`card-workflow is-${tone}`} data-testid="card-workflow" data-step={step.id} data-state={step.state}
      aria-label={`${run.name}, step ${step.index + 1} of ${run.steps.length}: ${STEP_STATE_LABEL[step.state]}`}>
      <HatchRule />
      <div className="wf-line" title={`${run.name} · ${run.task}`}>
        <svg className="wf-glyph" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h4v7h-4zM9.5 4.5h4v7h-4zM6.5 8h3" /></svg>
        <span className="wf-name">{run.name}</span>
        <span className="wf-step">Step {step.index + 1} of {run.steps.length}</span>
        <StepDots run={run} current={step.id} />
        <span className={`wf-state is-${tone}`}>{STEP_STATE_LABEL[step.state]}</span>
      </div>
      {says && <p className="wf-why">{says}</p>}
      <StepActions run={run} step={step} compact />
    </div>
  );
}
