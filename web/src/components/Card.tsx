import { HatchRule } from '../micro/HatchRule.tsx';
// One session on the canvas, in one of the mockup's densities: working, needs you, idle (compact).
import { memo, useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type Ref } from 'react';
import type { RunStep, SessionView, SubagentView } from '../../../shared/types.ts';
import { ago } from '../ago.ts';
import { attentionOf, isDone, plainText, requestDetail, stepLabel, titleOf } from '../briefing.ts';
import { Creature } from '../creature/Creature.tsx';
import { creatureOf } from '../creature/generate.ts';
import { AttentionMark, ChatPin, markLabel } from './ChatPin.tsx';
import { CardIcon } from './CardIcon.tsx';
import { interruptionLabel, isInterrupted, limitReady } from '../../../shared/interruption.ts';
import type { CardWait } from '../links/links.ts';
import { WaitChip } from '../links/WaitChip.tsx';
import { modelLabel } from '../../../shared/modelLabel.ts';
import { CardExtraRows, CardExtras } from './CardExtras.tsx';
import { boardChatKind } from '../../../shared/chatKind.ts';
import { useConversations } from '../canvas/conversations.ts';
import { INFRA_WIDTH } from '../board/zoneGeometry.ts';
import { useWorkflowStep } from '../workflows/store.ts';
import type { InfraTaskResult } from '../../../shared/infraTask.ts';
import { InfraChip, showsInfraChip } from './InfraChip.tsx';
import { MatrixGlyph } from '../micro/MatrixGlyph.tsx';
import { cardStateOf, type CardState } from '../cardState.ts';
import { DotBarcode } from '../micro/DotBarcode.tsx';
import { OutcomeChip } from '../outcome/OutcomeBadge.tsx';

const MAX_SUBS = 4;

/** A subagent's own small creature. */
export function SubCreature({ sub, provider }: { sub: SubagentView; provider: SessionView['provider'] }) {
  return <Creature {...creatureOf({ provider })} state={sub.state} size={20} />;
}

/** The activity line of a working session that says nothing more than its state line. */
const GENERIC_WORKING = 'Working';

/** The card's current-activity line: what a working session is doing, or what a waiting one says. */
export const hasActivity = (s: SessionView): boolean =>
  (s.state === 'working' || s.state === 'needs_you') && s.activity !== null && s.activity.trim() !== ''
  && !(s.state === 'working' && s.activity === GENERIC_WORKING);

/** The outcome kinds a finished label already says in words, so the chip beside it says only
    where the work went. */
const LABEL_SAYS: Record<string, readonly string[]> = {
  'Plan ready': ['planned'], Blocked: ['blocked'], Answered: ['answer'], Unchecked: ['unverified'], Done: ['verified'], 'To look at': ['verified'],
};


/** Cut off by a limit that has since reset: no longer red, only waiting for Continue. */
const readyToContinue = (s: SessionView, now: number): boolean => !!s.interruption && isInterrupted(s) && limitReady(s.interruption, now);

/** "Idle", or "Unknown" with the status as the app wrote it (when it wrote one) beside it. */
function QuietChips({ session }: { session: SessionView }) {
  if (session.state === 'idle') return <span className="chip">{session.stopped ? 'Stopped' : 'Idle'}</span>;
  const raw = session.rawStatus.trim();
  return <>
    <span className="chip">Unknown</span>
    {raw !== '' && <span className="chip raw" title={`Status as the app wrote it: ${raw}`}>{raw}</span>}
  </>;
}

/** State at a glance, including what a waiting chat needs from the owner. */
export function StateLine({ session, now = Date.now() }: { session: SessionView; now?: number }) {
  if (session.launchStatus) return <div className="state"><span className="chip">{session.launchStatus}</span></div>;
  if (session.state === 'working') return <div className="state"><i className="live" />Working</div>;
  // A limit that has reset: calm, with what to do next.
  if (readyToContinue(session, now)) {
    return <div className="state"><span className="request-state is-ready-continue" title={session.interruption!.reason}>
      <i className="ready-dot" aria-hidden="true" />Ready to continue
    </span></div>;
  }
  // Cut off by a limit, an error or its process ending: a red dot with "!" and what happened.
  if (session.interruption && isInterrupted(session)) {
    return <div className="state"><span className="request-state is-interrupted" title={session.interruption.reason}>
      <i className="alert-dot" aria-hidden="true">!</i>{interruptionLabel(session.interruption, now)}
    </span></div>;
  }
  if (session.state === 'needs_you') {
    // The word, its tone and its icon are the plate's state (web/src/cardState.ts), and the word is
    // the one the chat's closing divider says for the same turn: never a card-only synonym.
    const { word: stateLabel, tone, icon } = cardStateOf(session, now);
    // Beside the label, what it does not already say of the turn's outcome (shared/outcome.ts):
    // where the work went, and its kind when the label is another ("Question · Changed · verified").
    // Only a finished turn has one: a question asked mid-turn has none.
    const outcome = session.need === 'reply' || session.need === 'question' ? session.outcome : undefined;
    const whereOnly = !!outcome && (LABEL_SAYS[stateLabel] ?? []).includes(outcome.kind);
    return <div className="state"><span className={`request-state ${tone}`.trimEnd()}>{icon && <CardIcon name={icon} />}{stateLabel}</span>
      {outcome && (!whereOnly || outcome.where) && <OutcomeChip outcome={outcome} whereOnly={whereOnly} />}</div>;
  }
  return <div className="state"><QuietChips session={session} /></div>;
}

function Tick() {
  return <svg width="10" height="8" viewBox="0 0 10 8" aria-hidden="true"><path className="tick" d="M1 4.2 3.8 7 9 1" /></svg>;
}

export function SubState({ sub }: { sub: SubagentView }) {
  return sub.state === 'working'
    ? <span className="sub-state"><i className="live" />working</span>
    : <span className="sub-state"><Tick />done</span>;
}

function activityIcon(s: SessionView, now: number): Parameters<typeof CardIcon>[0]['name'] {
  if (s.need === 'interrupted') return s.interruption && limitReady(s.interruption, now) ? 'message' : 'alert';
  // Blocked: the reason wears the word's own alert mark, in its red.
  if (cardStateOf(s, now).key === 'blocked') return 'alert';
  if (s.need === 'terminal' || s.need === 'permission') return 'command';
  if (attentionOf(s) === 'look') return 'image';
  if (s.need) return 'message';
  const verb = s.activity?.split(' ', 1)[0]?.toLowerCase();
  switch (verb) {
    case 'editing': return 'edit';
    case 'reading': return 'read';
    case 'searching': return 'search';
    case 'running': case 'running:': return 'command';
    case 'writing': return 'message';
    default: return 'tool';
  }
}

function stepTime(step: RunStep): string {
  if (step.status === 'failed') return 'failed';
  if (step.status === 'running') return 'running';
  if (step.durationMs === undefined) return 'done';
  const seconds = step.durationMs / 1000;
  return seconds < 60 ? `${Math.round(seconds * 10) / 10}s` : `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
}

export function RunActivity({ session: s, now = Date.now() }: { session: SessionView; now?: number }) {
  const activity = hasActivity(s) ? plainText(s.state === 'needs_you' ? requestDetail(s) || s.activity! : s.activity!) : null;
  const current = useRef<HTMLLIElement>(null);
  // Replay the entrance on new text while keeping the row in the layout tree.
  useLayoutEffect(() => { current.current?.toggleAttribute('data-step-repeat'); }, [activity]);
  const steps = s.recentSteps ?? [];
  const empty = !activity && !steps.length;
  if (empty && s.state !== 'working') return null;
  return <ol className="run-steps" aria-label="Recent activity" aria-hidden={empty || undefined}>
    {steps.map((step, i) => <li key={i} className={`run-step is-${step.status}`} title={step.label}>
      <CardIcon name={step.kind} /><span>{stepLabel(step.label)}</span><small>{stepTime(step)}</small>
    </li>)}
    {activity && <li key="current" ref={current} className="run-step is-current">
      <CardIcon name={activityIcon(s, now)} /><span title={activity}>{activity}</span>
    </li>}
  </ol>;
}

function Subagents({ subs, provider }: { subs: SubagentView[]; provider: SessionView['provider'] }) {
  const shown = subs.slice(0, MAX_SUBS);
  const done = subs.filter((sub) => sub.state === 'done').length;
  return (
    <div className="subs" aria-label="Subagents">
      <div className="sub-progress"><span>Subagents</span><span>{done}/{subs.length} done</span>
        <progress aria-label="Completed subagents" value={done} max={subs.length} />
      </div>
      {shown.map((sub) => (
        <div className="sub" key={sub.id}>
          <SubCreature sub={sub} provider={provider} />
          <span className="sub-name" title={sub.type}>{sub.description.trim() || sub.type}</span>
          <SubState sub={sub} />
        </div>
      ))}
      {subs.length > shown.length && <span className="subs-more">and {subs.length - shown.length} more</span>}
    </div>
  );
}

export interface CardProps {
  session: SessionView;
  conversation?: { message?: number; pinned: boolean };
  style?: CSSProperties;
  dependencyReady?: boolean;
  infraResult?: InfraTaskResult;
  selected: boolean;
  now: number;
  onSelect(id: string, trigger: HTMLElement, keyboard: boolean): void;
  /** A press on the card: the start of a drag, or a click if it barely moves. */
  onPointerDown?(e: PointerEvent<HTMLElement>): void;
  /** The pointer currently holds this card. */
  dragging?: boolean;
  /** The card's place in its zone: staggers its entrance (docs/motion.md). */
  index?: number;
  /** ` is-hit` while the search box finds this card (Zone.tsx `searchClass`). */
  searchClass?: string;
  /** A prompt queued for this card, waiting on other sessions (web/src/links): its state shows "Waiting for …". */
  wait?: CardWait | null;
  ref?: Ref<HTMLElement>;
}

export function Card({
  session: s, style, conversation, infraResult, dependencyReady = false, selected, now, onSelect, onPointerDown, dragging, index = 0, searchClass = '', wait = null, ref,
}: CardProps) {
  const { kinds, pins, attentionMarks } = useConversations();
  const marked = attentionMarks?.includes(s.id);
  const kind = boardChatKind(s, kinds?.[s.id], wait?.chatKind);
  const workflow = useWorkflowStep(s.id);
  const infra = showsInfraChip(s, kind, wait, workflow?.step);
  const openChat = (trigger: HTMLElement, keyboard: boolean) => onSelect(s.id, trigger, keyboard);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openChat(e.currentTarget, true); }
  };
  // One state for the plate, the word and the card's colour (web/src/cardState.ts).
  const shown = cardStateOf(s, now);
  const lastMessage = conversation ? conversation.message ?? s.lastPromptAt : null;
  const since = ago(lastMessage ?? s.stateSince, now);
  const ageLabel = lastMessage ? (conversation?.message ? 'You' : 'Last prompt') : 'Last active';

  // The CSS stagger stops at ten. Keep the inherited delay stable for later cards.
  const stagger = Math.min(index, 10);
  return (
    <article
      ref={ref}
      className={`card ${shown.card}${infra ? ' infra-chip' : ''}${selected ? ' is-selected' : ''}${dragging ? ' is-dragging' : ''}${wait ? `${wait.kind === 'message' ? ' has-queued' : ' is-waiting'}${wait.blocked ? ' is-blocked' : ''}` : ''}${searchClass}`}
      data-fixed-size={style?.height ? true : undefined}
      style={{ ...style, width: infra ? INFRA_WIDTH : style?.width, '--i': stagger } as CSSProperties}
      data-card-id={s.id}
      data-launched={s.launchKey ? true : undefined}
      aria-description={marked ? markLabel : undefined}
      data-chat-kind={kind}
      data-infra={infra ? true : undefined}
      data-conversation={conversation ? '' : undefined}
      tabIndex={0}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => openChat(e.currentTarget, e.detail === 0)}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
    >
      {marked && <AttentionMark />}
      {kind === 'task' && (conversation?.pinned ?? pins.includes(s.id)) && <ChatPin />}
      {infra ? <InfraChip result={infraResult} session={s} step={workflow?.step} wait={wait} /> :
        <>
          <CardBody session={s} since={since} ageLabel={ageLabel} stateKey={shown.key} plate={shown.plate}
            now={s.state === 'idle' || s.state === 'unknown' ? undefined : now} />
          {wait && <div className="link-wait-row"><WaitChip onOpenChat={openChat} wait={wait} destination={titleOf(s)} /></div>}
          {!wait && dependencyReady && <span className="chip linked-ready"><CardIcon name="done"/>Ready</span>}
          <CardExtras session={s} now={now} />
          <CardDetails session={s} index={index} />
        </>}
    </article>
  );
}

// Quiet cards only need the displayed age. Active lines, countdowns and schedule
// badges keep the full clock, and pointer handlers stay on the live wrapper.
const CardBody = memo(function CardBody({ session: s, now, since, ageLabel, stateKey, plate }: {
  session: SessionView; now?: number; since: string; ageLabel: string;
  stateKey: CardState['key']; plate: CardState['plate'];
}) {
  const title = titleOf(s);
  const compact = s.state === 'idle' || s.state === 'unknown';
  return <>
    <div className="card-summary">
      <MatrixGlyph state={plate} />
      <StateLine key={stateKey} session={s} now={now} />
      <span className="card-age" title={`${ageLabel} · ${since}`}>{since}</span>
      <Creature {...creatureOf(s)} label={s.acp?.name} state={isDone(s) ? 'done' : s.state} size={20} />
    </div>
    <div className="card-head"><h3 className="title" title={title}>{title}</h3></div>
    {!compact && <RunActivity session={s} now={now} />}
  </>;
});

const CardDetails = memo(function CardDetails({ session: s, index }: { session: SessionView; index: number }) {
  const model = modelLabel(s.provider, s.model, s.effort) || (s.acp ? 'Not reported' : '');
  return <>
    {s.subagents.length > 0 && <>
      <HatchRule className="section-rule" />
      <Subagents subs={s.subagents} provider={s.provider} />
    </>}
    {(s.acp || s.model || s.branch) && <dl className="board-card-facts">
      {s.acp && <><dt>Agent</dt><dd title={s.acp.name}>{s.acp.name}</dd></>}
      {model && <><dt>Model</dt><dd title={model}>{model}</dd></>}
      {s.branch && <><dt>Branch</dt><dd title={s.branch}>{s.branch}</dd></>}
    </dl>}
    <CardExtraRows session={s} />
    <HatchRule className="section-rule" />
    <div className="board-card-footer" aria-hidden="true"><DotBarcode id={s.id} unit={3} length={30} />
      <span>C / {String(index + 1).padStart(2, '0')}</span>
    </div>
  </>;
});
