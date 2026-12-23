// A board plan as the owner reads it (shared/plans.ts, docs/plans.md): one line a step, a status
// glyph and the step's title, the way Claude's task list reads. On an orchestrator's card it is
// compact (a few steps, the rest counted); in the chat it sits above the composer with each step's
// status in words. A step a chat carries opens that chat. State is a glyph and a word, never a
// stripe or a colour alone.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type MouseEvent } from 'react';
import { ReviewButton } from './ReviewButton.tsx';
import { markPlanSeen, usePlanPhase, usePlanSeen } from './settle.ts';
import { STATUS_WORD, type PlanView, type StepStatus, type StepView } from '../../../shared/plans.ts';

const CHECK = 'M4.8 8.3l2.1 2.1 4.3-4.6';

/** The step's status as a 14px glyph: done a filled check, in progress a ring with a live core,
    to do a dotted ring, needs you an amber "!", failed a red cross, blocked a ring with a bar. */
export function StepGlyph({ status }: { status: StepStatus }) {
  return (
    <svg className="plan-glyph" data-status={status} width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      {status === 'done' && <><circle cx="8" cy="8" r="7" className="fill" /><path d={CHECK} className="mark" /></>}
      {status === 'active' && <><circle cx="8" cy="8" r="6.25" className="ring" /><circle cx="8" cy="8" r="2.6" className="core" /></>}
      {status === 'pending' && <circle cx="8" cy="8" r="6.25" className="ring is-dotted" />}
      {status === 'needs_you' && <><circle cx="8" cy="8" r="7" className="fill" /><path d="M8 4.6v4.2M8 11.2v.2" className="mark" /></>}
      {status === 'failed' && <><circle cx="8" cy="8" r="7" className="fill" /><path d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8" className="mark" /></>}
      {status === 'blocked' && <><circle cx="8" cy="8" r="6.25" className="ring" /><path d="M5 8h6" className="bar" /></>}
      {status === 'skipped' && <><circle cx="8" cy="8" r="6.25" className="ring is-dotted" /><path d="M5.5 8h5" className="bar" /></>}
    </svg>
  );
}

// Keep the full delivery state in the step, its tooltip and accessible name.
function chatWord(step: StepView) {
  if (step.checkedAt !== undefined) return 'Checked';
  if (step.word.startsWith('Staged ')) return 'Staged';
  if (step.word.startsWith('Branch ') && step.word.endsWith(' · not merged')) return 'Not merged';
  const pending = step.word.match(/ · ((?:install|release|merge) pending)$/)?.[1];
  return pending ? pending.charAt(0).toUpperCase() + pending.slice(1) : step.word;
}

export function PlanStepRow({ step, compact, onOpen, style, relationship, children }: { children?: ReactNode; step: StepView; compact: boolean; style?: CSSProperties; relationship?: string; onOpen?(id: string, trigger: HTMLButtonElement, keyboard: boolean): void }) {
  // The glyph pops once when the status changes after the step was first drawn (motion.css), never on arrival.
  const first = useRef(step.status);
  const changed = step.status !== first.current;
  const tip = [step.word, step.detail, relationship, step.chatKind === 'infra' ? 'Infrastructure chat' : null].filter(Boolean).join(' · ');
  const review = !compact && step.review;
  const hint = useRef<HTMLSpanElement>(null);
  const hideHint = () => hint.current?.hidePopover();
  const inner = children ?? <>
    <span className={`plan-glyph-box${changed ? ' is-changed' : ''}`} key={step.status}><StepGlyph status={step.status} /></span>
    <span className="plan-step-title">{step.title}</span>
    {compact || review
      ? <span className="plan-sr">: {step.word}</span>
      : <span className="plan-step-word">{chatWord(step)}</span>}
  </>;
  return (
    <li style={style} data-step-id={step.id} data-chat-kind={step.chatKind} className={`plan-step is-${step.status}`} title={`${step.title}\n${tip}`}
      onFocus={e => {
        if (e.target.matches(':focus-visible')) hint.current?.showPopover();
      }}
      onBlur={hideHint} onClickCapture={hideHint} onKeyDown={e => {
        if (e.key === 'Escape' && hint.current?.matches(':popover-open')) {
          e.stopPropagation();
          hideHint();
        }
      }}>
      {step.chat && onOpen ? (
        <button type="button" className="plan-step-row" aria-label={`${step.title}: ${tip}. Open its chat`}
          onClick={(e: MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); onOpen(step.chat!, e.currentTarget, e.detail === 0); }}>
          {inner}
        </button>
      ) : <div className="plan-step-row">{inner}{relationship && <span className="plan-sr">{relationship}</span>}</div>}
      {review && <ReviewButton key={review.result} action={review} title={step.title} />}
      {!compact && <span ref={hint} popover="manual" className="plan-step-hint" aria-hidden="true">
        {step.title}<br />{tip}
      </span>}
    </li>
  );
}

export interface PlanChecklistProps {
  plan: PlanView;
  /** On a card: at most this many steps, those still open first after the last done one. */
  max?: number;
  /** 'card': glyph and title; 'chat': the status in words too. */
  variant: 'card' | 'chat';
  onOpen?(id: string, trigger: HTMLButtonElement, keyboard: boolean): void;
}

/** Which steps a compact list shows: the window around where the work is, so the step in progress
    and what comes next stay in view as earlier steps finish. */
export function visibleSteps(steps: readonly StepView[], max: number): { shown: StepView[]; before: number; after: number } {
  if (steps.length <= max) return { shown: [...steps], before: 0, after: 0 };
  const settled = (s: StepView) => s.status === 'done' || s.status === 'skipped';
  const firstOpen = steps.findIndex((s) => !settled(s));
  const start = firstOpen < 0 ? steps.length - max : Math.max(0, Math.min(firstOpen - 1, steps.length - max));
  return { shown: steps.slice(start, start + max), before: start, after: steps.length - start - max };
}

export function PlanChecklist({ plan, max, variant, onOpen }: PlanChecklistProps) {
  const compact = variant === 'card';
  const { shown, before, after } = max ? visibleSteps(plan.steps, max) : { shown: plan.steps, before: 0, after: 0 };
  return (
    <div className={`plan-list is-${variant}`}>
      {before > 0 && <p className="plan-more">{before} done above</p>}
      <ol aria-label={`${plan.title}: ${plan.done} of ${plan.total} done`}>
        {shown.map((s) => <PlanStepRow key={s.id} step={s} compact={compact} onOpen={onOpen} />)}
      </ol>
      {after > 0 && <p className="plan-more">{after} more</p>}
    </div>
  );
}

/** The count beside a plan's title: "2 of 5", or "Done" once every step is done or skipped. */
export function planCount(plan: PlanView): string {
  const count = `${plan.done} of ${plan.total}`;
  if (plan.settledAt === undefined) return count;
  if (plan.status === 'skipped') return 'Skipped';
  return plan.steps.some(s => s.checkedAt !== undefined) ? count + ' · Done' : 'Done';
}

/** A finished plan folded to one line: "✓ <title> · done". */
export function PlanDone({ plan }: { plan: PlanView }) {
  return (
    <p className="plan-done" title={`${plan.title}: ${planCount(plan)}, ${plan.done} of ${plan.total}`}>
      <StepGlyph status={plan.status} /><span className="plan-done-title">{plan.title}</span><span className="plan-done-word">· {plan.status === 'skipped' ? 'skipped' : 'done'}</span>
    </p>
  );
}

/** The plan at the foot of its owner's chat: its title and count, folding open and closed. A
    finished plan shows whole for a moment, then folds to its one line; the owner can open it
    again. Having it on screen counts as the owner having seen it, so it leaves the card. */
export function ChatPlan({ plan, onOpen }: { plan: PlanView; onOpen?: PlanChecklistProps['onOpen'] }) {
  const seen = usePlanSeen(plan.owner);
  const phase = usePlanPhase(plan, seen);
  // The owner's own fold wins until the plan settles again (a new settledAt).
  const [choice, setChoice] = useState<{ at: number | undefined; open: boolean } | null>(null);
  const settledFold = plan.settledAt !== undefined && phase !== 'open';
  const open = choice && choice.at === plan.settledAt ? choice.open : !settledFold;
  useEffect(() => { if (plan.settledAt !== undefined) markPlanSeen(plan.owner, Date.now()); }, [plan.owner, plan.settledAt]);
  const status = plan.settledAt !== undefined ? planCount(plan) : STATUS_WORD[plan.status];
  return (
    <section className={`cs-plan is-${plan.status}${plan.settledAt !== undefined ? ' is-settled' : ''}`} aria-label="Plan">
      <button type="button" className="cs-plan-head" aria-expanded={open} onClick={() => setChoice({ at: plan.settledAt, open: !open })}>
        <StepGlyph status={plan.status} />
        <span className="cs-plan-title" title={plan.title}>{plan.title}</span>
        <span className="cs-plan-count" title={status}>{planCount(plan)}</span>
        <svg className="cs-plan-chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" /></svg>
      </button>
      {open && <PlanChecklist plan={plan} variant="chat" onOpen={onOpen} />}
    </section>
  );
}
