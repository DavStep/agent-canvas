import { HatchRule } from '../micro/HatchRule.tsx';
import { useId, useRef, type CSSProperties } from 'react';
import type { SessionView } from '../../../shared/types.ts';
import { BoardGlobe } from '../agent/BoardGlobe.tsx';
import { cardStateKey, cardStateOf } from '../cardState.ts';
import { useConversations } from '../canvas/conversations.ts';
import { AttentionMark, ChatPin, CompactPin, markLabel, useChatMenu } from './ChatPin.tsx';
import { plainText } from '../briefing.ts';
import type { CardWait } from '../links/links.ts';
import { WaitChip } from '../links/WaitChip.tsx';
import { hasActivity, RunActivity, StateLine } from './Card.tsx';
import type { PlanView } from '../../../shared/plans.ts';
import { PlanChecklist, planCount, PlanDone } from '../plans/PlanChecklist.tsx';
import { usePlanPhase, usePlanSeen } from '../plans/settle.ts';

interface Props {
  ref(node: HTMLElement | null): void;
  onPointerDown?: React.PointerEventHandler<HTMLElement>;
  cardId: string;
  destination?: string;
  style?: CSSProperties;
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
  /** The project's other orchestrator conversations, hung under the card. */
  others?: OrchestratorBox[];
}

/** Steps a card shows at once; the rest are counted. */
const PLAN_ROWS = 4;

/** Another orchestrator conversation in the same project: on another subscription or model. */
export interface OrchestratorBox { id: string; account: string; model: string; session?: SessionView }
/** Boxes shown under the card; the rest are counted on a last row. */
const BOX_ROWS = 3;
/** The boxes' rows and the gap above them, as the zone stacks the cards below (Zone.tsx measure). */
const BOX_ROW = 30, BOX_GAP = 6;
export const boxesHang = (n: number) => n ? BOX_GAP + BOX_ROW * Math.min(n, BOX_ROWS + 1) : 0;

/** The other orchestrators, hung under the card like tabs: each says its login and state. */
function OtherOrchestrators({ boxes, now, onOpen }: { boxes: OrchestratorBox[]; now: number; onOpen(id: string, trigger: HTMLElement, keyboard: boolean): void }) {
  const { attentionMarks, pins } = useConversations();
  const shown = boxes.length > BOX_ROWS + 1 ? boxes.slice(0, BOX_ROWS) : boxes;
  const rest = boxes.length - shown.length;
  const { actions, menu } = useChatMenu(id => {
    const box = shown.find(b => b.id === id);
    return box && { label: `${box.account} orchestrator`, canPin: true };
  });
  return <ul className="orch-others" aria-label="Other orchestrators in this project" onClick={e => e.stopPropagation()}>
    {shown.map(b => {
      const marked = attentionMarks?.includes(b.id);
      const state = b.session ? cardStateOf(b.session, now) : null;
      return <li key={b.id}>
        <button type="button" className="orch-other" data-ink={state?.ink ?? 'idle'} title={`${b.account} · ${b.model}`}
          aria-label={`${b.account} orchestrator, ${b.model}${state ? `, ${state.word}` : ''}`}
          {...actions(b.id)} aria-description={marked ? markLabel : undefined}
          onClick={e => onOpen(b.id, e.currentTarget, e.detail === 0)}>
          <span className="orch-other-dot" aria-hidden="true" />
          <span className="orch-other-account">{b.account}</span>
          {marked && <AttentionMark />}
          {pins.includes(b.id) && <CompactPin />}
          <span className="orch-other-state">{state?.word ?? 'Idle'}</span>
        </button>
      </li>;
    })}
    {menu}
    {rest > 0 && <li className="orch-other-more">+{rest} more in Switch orchestrator</li>}
  </ul>;
}

export function OrchestratorCard({ ref, onPointerDown, cardId, destination, style, zoneName, session, registered, pinned = false, selected, hit, now, wait, onOpen, plan, onOpenStep, others }: Props) {
  const { attentionMarks } = useConversations();
  const marked = session && attentionMarks?.includes(session.id);
  const opener = useRef<HTMLButtonElement>(null);
  const detailId = useId();
  const hasLog = session && (hasActivity(session) || !!session.recentSteps?.length);
  // A finished plan shows Done, folds to one line, then leaves the card (docs/plans.md).
  const phase = usePlanPhase(plan, usePlanSeen(plan?.owner));
  const shown = phase === 'gone' ? undefined : plan;
  const excerpt = session && !hasLog && !shown && plainText(session.lastAnswer?.trim() || session.lastPrompt || '');
  const Surface = session ? 'article' : 'div';
  return <Surface ref={ref} style={style} data-fixed-size={style?.height ? true : undefined} className={`card project-chat-card orchestrator-card${selected ? ' is-selected' : ''}${hit}`}
    data-card-id={cardId} data-note-target={destination ?? cardId} data-hang={others?.length ? boxesHang(others.length) : undefined} aria-current={selected || undefined} tabIndex={-1}
    onPointerDown={onPointerDown && (e => {
      if (!(e.target as Element).closest('button:not(.orchestrator-open), a')) onPointerDown(e);
    })}
    onFocus={e => { if (e.target === e.currentTarget) opener.current?.focus({ preventScroll: true }); }}
    onClick={e => { if (opener.current) onOpen(opener.current, e.detail === 0); }}>
    {marked && <AttentionMark />}
    {session && pinned && <ChatPin />}
    <div className="orchestrator-head">
      <span className="orchestrator-globe"><BoardGlobe /></span>
      <div>
        <button className="orchestrator-open" type="button" ref={opener} aria-current={selected || undefined} aria-label={`Project orchestrator in ${zoneName}${marked ? `, ${markLabel}` : ''}`}
          aria-describedby={detailId}>
          Orchestrator
        </button>
        <div id={detailId}>
          {session ? <StateLine key={cardStateKey(session, now)} session={session} now={now} /> :
            <span className="orchestrator-hint">{registered ? 'Open conversation' : 'Start conversation'}</span>}
        </div>
      </div>
    </div>
    {wait && <><HatchRule className="section-rule" /><div><WaitChip onOpenChat={onOpen} wait={wait} destination={`${zoneName} · Orchestrator`} /></div></>}
    {session && hasLog && <RunActivity session={session} />}
    {shown && phase === 'folded' && <div className="orch-plan is-folded"><HatchRule className="section-rule" /><PlanDone plan={shown} /></div>}
    {shown && phase === 'open' && <div className={`orch-plan${shown.settledAt !== undefined ? ' is-settled' : ''}`}>
      <HatchRule className="section-rule" />
      <p className="orch-plan-head"><span className="orch-plan-title" title={shown.title}>{shown.title}</span><span className="orch-plan-count">{planCount(shown)}</span></p>
      <PlanChecklist plan={shown} variant="card" max={PLAN_ROWS} onOpen={onOpenStep} />
    </div>}
    {excerpt && <p className="project-chat-excerpt" title={excerpt}>{excerpt}</p>}
    {others && others.length > 0 && onOpenStep && <OtherOrchestrators boxes={others} now={now} onOpen={onOpenStep} />}
  </Surface>;
}
