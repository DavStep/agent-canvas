// The stage on the canvas: the cards the agent puts up while it talks (a session, a zone, the
// usage, the open threads), each with Pin and ×, and the light on what it is pointing at. The
// light is a style rule on the target's selector rather than a class, so it stays on through the
// canvas's re-renders: a soft ring in the highlight colour and one slow pulse as it lands.
//
// Adapted from voicestage by snek-git, used with permission (web/js/stage.js and cards.js). See NOTICE.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Layout, Snapshot } from '../../../shared/types.ts';
import { UsageChart } from '../profile/UsageSettings.tsx';
import type { StageCard } from './stage.ts';
import { factsFor, type CardFacts } from './stageFacts.ts';
import { litSelector, type PreviewPin } from './targets.ts';
import { useCallApi, useCallState, useStage } from './useCall.tsx';

const PinIcon = () => (
  <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2.5h4l-.5 4 2.5 2.5H4l2.5-2.5zM8 9v4.5" /></svg>
);
const CloseIcon = () => (
  <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
);

function Card({ card, facts, lit, onOpen }: { card: StageCard; facts: CardFacts | null; lit: boolean; onOpen(id: string): void }) {
  const api = useCallApi();
  if (!api) return null;
  const title = facts?.title ?? card.id;
  const opens = card.kind === 'session' && card.ref !== null;
  return (
    <article className={`stage-card is-${card.kind}${card.pinned ? ' is-pinned' : ''}${lit ? ' is-lit' : ''}`} data-stage-card={card.id} aria-label={title}>
      <header className="stage-card-top">
        {opens ? (
          <button type="button" className="stage-card-title" onClick={() => onOpen(card.ref!)} title="Open its chat">{title}</button>
        ) : <h3 className="stage-card-title">{title}</h3>}
        <button type="button" className={`stage-icon${card.pinned ? ' is-on' : ''}`} aria-pressed={card.pinned} data-testid="stage-pin"
          aria-label={card.pinned ? `Unpin ${title}` : `Pin ${title}`} title={card.pinned ? 'Pinned: stays until cleared' : 'Pin'}
          onClick={() => (card.pinned ? api.unpin(card.id) : api.pin(card.id))}><PinIcon /></button>
        <button type="button" className="stage-icon" aria-label={`Take ${title} off the stage`} title="Take off" onClick={() => api.remove(card.id)}><CloseIcon /></button>
      </header>
      {facts?.sub && <p className="stage-card-sub">{facts.sub}</p>}
      {facts && facts.facts.length > 0 && (
        <dl className="stage-facts">
          {facts.facts.map((f) => (
            <div key={f.label} className={f.tone ? `is-${f.tone}` : undefined}><dt>{f.label}</dt><dd>{f.value}</dd></div>
          ))}
        </dl>
      )}
      {facts?.bars && facts.bars.length > 1 && <UsageChart days={facts.bars} unit={card.period === 'all' || card.period === '30d' ? 'week' : 'day'} />}
      {facts && facts.rows.length > 0 && (
        <ul className="stage-rows">
          {facts.rows.map((r) => (
            <li key={r.id} className={r.tone ? `is-${r.tone}` : undefined}><span className="stage-row-label">{r.label}</span><span className="stage-row-detail">{r.detail}</span></li>
          ))}
        </ul>
      )}
      {!facts && <p className="stage-card-sub">Not on the canvas any more.</p>}
    </article>
  );
}

/** The pointer: an arrow that glides to what the call points at and rests just left of it,
    following it while the canvas travels (the owner's reference video; no side stripe, it is a
    mark beside the thing). Hidden when the thing is out of the canvas's view. */
const POINTER_GLIDE_S = 0.14;
function StagePointer({ selector }: { selector: string | null }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const arrow = el.current;
    if (!selector || !arrow) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let at: { x: number; y: number } | null = null;
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      frame = requestAnimationFrame(tick);
      const target = document.querySelector(selector);
      const view = document.querySelector('.workspace')?.getBoundingClientRect();
      const r = target?.getBoundingClientRect();
      const seen = !!r && !!view && r.width > 0 && r.top >= view.top && r.top + 12 <= view.bottom && r.left - 40 >= view.left && r.left <= view.right;
      arrow.dataset.shown = seen ? 'yes' : 'no';
      if (!seen || !r) { last = now; return; }
      const want = { x: r.left - 34, y: r.top + Math.min(r.height / 2, 22) - 10 };
      const k = still || !at ? 1 : 1 - Math.exp(-Math.min(0.1, (now - last) / 1000) / POINTER_GLIDE_S);
      last = now;
      at = at ? { x: at.x + (want.x - at.x) * k, y: at.y + (want.y - at.y) * k } : want;
      arrow.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
    });
    return () => { cancelAnimationFrame(frame); arrow.dataset.shown = 'no'; };
  }, [selector]);
  return createPortal(
    <div ref={el} className="stage-pointer" data-shown="no" aria-hidden="true" data-testid="stage-pointer">
      <svg width="28" height="20" viewBox="0 0 28 20"><path d="M2 6.5h13V2l11 8-11 8v-4.5H2Z" /></svg>
    </div>,
    document.body,
  );
}

export function StageOverlay({ snapshot, layout, previews, now, onOpen }: { snapshot: Snapshot | null; layout: Layout | null; previews: readonly PreviewPin[]; now: number; onOpen(id: string): void }) {
  const api = useCallApi();
  const stage = useStage();
  const call = useCallState();
  const [, usageTick] = useState(0);
  useEffect(() => api?.onUsage(() => usageTick((n) => n + 1)), [api]);

  // The light: a rule on the lit target's selector, kept while it is lit.
  const selector = stage.lit ? litSelector(stage.lit, previews) : null;
  useEffect(() => {
    if (!selector) return;
    const style = document.createElement('style');
    style.dataset.voiceLight = '';
    style.textContent = `${selector} { outline: 2px solid var(--stage-light); outline-offset: 4px; box-shadow: 0 0 0 8px var(--stage-glow), var(--card-shadow); animation: stage-light-land var(--t-stage-land) var(--ease-out) 1; }`;
    document.head.append(style);
    return () => style.remove();
  }, [selector]);

  const pointer = api ? <StagePointer selector={selector} /> : null;
  if (!api || stage.cards.length === 0) return pointer;
  const litCard = stage.lit?.kind === 'card' ? stage.lit.id : null;
  return (
    <>{pointer}<aside className={`voice-stage${call.on ? ' is-live' : ''}`} aria-label="Stage" data-testid="voice-stage" data-no-pan="">
      {stage.cards.map((c) => (
        <Card key={c.id} card={c} lit={c.id === litCard || (stage.lit !== null && c.ref === stage.lit.id)}
          facts={factsFor(c, snapshot, layout, c.kind === 'usage' ? api.usageFor(c.period) : null, now)} onOpen={onOpen} />
      ))}
    </aside></>
  );
}
