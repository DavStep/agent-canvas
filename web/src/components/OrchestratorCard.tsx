import { useId, useRef, type CSSProperties, type PointerEvent } from 'react';
import type { SessionView } from '../../../shared/types.ts';
import { orbState } from '../agent/agent.ts';
import { IdleGlobe } from '../agent/IdleGlobe.tsx';
import { plainText } from '../briefing.ts';
import type { CardWait } from '../links/links.ts';
import { WaitChip } from '../links/WaitChip.tsx';
import { hasActivity, RunActivity, StateLine } from './Card.tsx';

interface Props {
  ref(node: HTMLElement | null): void;
  cardId: string;
  style?: CSSProperties;
  onPointerDown?(e: PointerEvent<HTMLElement>): void;
  zoneName: string;
  session?: SessionView;
  registered: boolean;
  selected: boolean;
  hit: string;
  now: number;
  wait?: CardWait;
  onOpen(trigger: HTMLElement, keyboard: boolean): void;
}

export function OrchestratorCard({ ref, cardId, style, onPointerDown, zoneName, session, registered, selected, hit, now, wait, onOpen }: Props) {
  const opener = useRef<HTMLButtonElement>(null);
  const detailId = useId();
  const hasLog = session && (hasActivity(session) || !!session.recentSteps?.length);
  const excerpt = session && !hasLog && plainText(session.lastAnswer?.trim() || session.lastPrompt || '');
  const Surface = session ? 'article' : 'div';
  return <Surface ref={ref} style={style} onPointerDown={onPointerDown} data-fixed-size={style?.height ? true : undefined} className={`card project-chat-card orchestrator-card${selected ? ' is-selected' : ''}${hit}`}
    data-card-id={cardId} aria-current={selected || undefined} tabIndex={-1}
    onFocus={e => { if (e.target === e.currentTarget) opener.current?.focus({ preventScroll: true }); }}
    onClick={e => { if (opener.current) onOpen(opener.current, e.detail === 0); }}>
    <div className="orchestrator-head">
      <span className="orchestrator-globe"><IdleGlobe kind={orbState(session).kind} ring={false} crisp paused /></span>
      <div>
        <button className="orchestrator-open" type="button" ref={opener} aria-current={selected || undefined} aria-label={`Project orchestrator in ${zoneName}`}
          aria-describedby={detailId}>
          Orchestrator
        </button>
        <div id={detailId}>
          {session ? <StateLine session={session} now={now} conversation /> :
            <span className="orchestrator-hint">{registered ? 'Open conversation' : 'Start conversation'}</span>}
        </div>
      </div>
    </div>
    {wait && <div className="link-wait-row"><WaitChip wait={wait} /></div>}
    {session && hasLog && <RunActivity session={session} />}
    {excerpt && <p className="project-chat-excerpt" title={excerpt}>{excerpt}</p>}
  </Surface>;
}
