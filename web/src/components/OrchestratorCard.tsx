import { HatchRule } from '../micro/HatchRule.tsx';
import { useId, useRef, type CSSProperties, type PointerEvent } from 'react';
import type { SessionView } from '../../../shared/types.ts';
import { BoardGlobe } from '../agent/BoardGlobe.tsx';
import { cardStateKey } from '../cardState.ts';
import { ChatPin } from './ChatPin.tsx';
import { plainText } from '../briefing.ts';
import type { CardWait } from '../links/links.ts';
import { WaitChip } from '../links/WaitChip.tsx';
import { hasActivity, RunActivity, StateLine } from './Card.tsx';
import type { PlanView } from '../../../shared/plans.ts';
import { PlanChecklist, planCount, PlanDone } from '../plans/PlanChecklist.tsx';
import { usePlanPhase, usePlanSeen } from '../plans/settle.ts';

interface Props {
  ref(node: HTMLElement | null): void;
  cardId: string;
  destination?: string;
  style?: CSSProperties;
  onPointerDown?(e: PointerEvent<HTMLElement>): void;
  zoneName: string;
  session?: SessionView;
  registered: boolean;
  pinned?: boolean;
  selected: boolean;
  hit: string;
  now: number;
  wait?: CardWait;
  onOpen(trigger: HTMLElement, keyboard: boolean): void;
  /** Its current plan (web/src/plans): a compact checklist under the head, each step opening its chat. */
  plan?: PlanView;
  onOpenStep?(id: string, trigger: HTMLElement, keyboard: boolean): void;
}

/** Steps a card shows at once; the rest are counted. */
const PLAN_ROWS = 4;

export function OrchestratorCard({ ref, cardId, destination, style, onPointerDown, zoneName, session, registered, pinned = false, selected, hit, now, wait, onOpen, plan, onOpenStep }: Props) {
  const opener = useRef<HTMLButtonElement>(null);
  const detailId = useId();
  const hasLog = session && (hasActivity(session) || !!session.recentSteps?.length);
  // A finished plan shows Done, folds to one line, then leaves the card (docs/plans.md).
  const phase = usePlanPhase(plan, usePlanSeen(plan?.owner));
  const shown = phase === 'gone' ? undefined : plan;
  const excerpt = session && !hasLog && !shown && plainText(session.lastAnswer?.trim() || session.lastPrompt || '');
  const Surface = session ? 'article' : 'div';
  return <Surface ref={ref} style={style} onPointerDown={onPointerDown} data-fixed-size={style?.height ? true : undefined} className={`card project-chat-card orchestrator-card${selected ? ' is-selected' : ''}${hit}`}
    data-card-id={cardId} data-note-target={destination ?? cardId} aria-current={selected || undefined} tabIndex={-1}
    onFocus={e => { if (e.target === e.currentTarget) opener.current?.focus({ preventScroll: true }); }}
    onClick={e => { if (opener.current) onOpen(opener.current, e.detail === 0); }}>
    {session && pinned && <ChatPin />}
    <div className="orchestrator-head">
      <span className="orchestrator-globe"><BoardGlobe /></span>
      <div>
        <button className="orchestrator-open" type="button" ref={opener} aria-current={selected || undefined} aria-label={`Project orchestrator in ${zoneName}`}
          aria-describedby={detailId}>
          Orchestrator
        </button>
        <div id={detailId}>
          {session ? <StateLine key={cardStateKey(session, now)} session={session} now={now} /> :
            <span className="orchestrator-hint">{registered ? 'Open conversation' : 'Start conversation'}</span>}
        </div>
      </div>
    </div>
    {wait && <><HatchRule className="section-rule" /><div><WaitChip wait={wait} /></div></>}
    {session && hasLog && <RunActivity session={session} />}
    {shown && phase === 'folded' && <div className="orch-plan is-folded"><HatchRule className="section-rule" /><PlanDone plan={shown} /></div>}
    {shown && phase === 'open' && <div className={`orch-plan${shown.settledAt !== undefined ? ' is-settled' : ''}`}>
      <HatchRule className="section-rule" />
      <p className="orch-plan-head"><span className="orch-plan-title" title={shown.title}>{shown.title}</span><span className="orch-plan-count">{planCount(shown)}</span></p>
      <PlanChecklist plan={shown} variant="card" max={PLAN_ROWS} onOpen={onOpenStep} />
    </div>}
    {excerpt && <p className="project-chat-excerpt" title={excerpt}>{excerpt}</p>}
  </Surface>;
}
