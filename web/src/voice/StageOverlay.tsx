// The stage on the canvas: the cards the agent puts up while it talks (a session, a zone, the
// usage, the open threads), each with Pin and ×, and the light on what it is pointing at. The
// light is a style rule on the target's selector rather than a class, so it stays on through the
// canvas's re-renders: a soft glow in the highlight colour that swells as it lands and fades out
// on its own (STAGE_LIGHT_MS), or as soon as the owner clicks what it lights or the call ends.
//
// Adapted from voicestage by snek-git, used with permission (web/js/stage.js and cards.js). See NOTICE.
import { useEffect, useState } from 'react';
import type { Layout, Snapshot } from '../../../shared/types.ts';
import { CardView } from '../widgets/blocks/cards.tsx';
import { useArrival } from '../widgets/kit/motion.ts';
import type { StageCard } from './stage.ts';
import { factsFor, type CardFacts } from './stageFacts.ts';
import { litSelector, type PreviewPin } from './targets.ts';
import { useCallApi, useCallState, useStage } from './useCall.tsx';
import { useWidget } from '../agui/useAgui.tsx';
import { WidgetCard } from '../agui/Widget.tsx';

const PinIcon = () => (
  <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2.5h4l-.5 4 2.5 2.5H4l2.5-2.5zM8 9v4.5" /></svg>
);
const CloseIcon = () => (
  <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
);

/** A generative widget on the stage (render_widget with place stage, docs/agui.md). */
function WidgetStageCard({ card, lit }: { card: StageCard; lit: boolean }) {
  const api = useCallApi();
  const widget = useWidget(card.ref);
  if (!api) return null;
  const title = widget?.title ?? 'Widget';
  return (
    <div className={`stage-card is-widget${card.pinned ? ' is-pinned' : ''}${lit ? ' is-lit' : ''}`} data-stage-card={card.id}>
      {widget ? <WidgetCard widget={widget} place="stage" header={<StageButtons card={card} title={title} />} />
        : <><header className="stage-card-top"><h3 className="stage-card-title">{title}</h3><StageButtons card={card} title={title} /></header><p className="stage-card-sub">Not available any more.</p></>}
    </div>
  );
}

function StageButtons({ card, title }: { card: StageCard; title: string }) {
  const api = useCallApi();
  if (!api) return null;
  return <>
    <button type="button" className={`stage-icon${card.pinned ? ' is-on' : ''}`} aria-pressed={card.pinned} data-testid="stage-pin"
      aria-label={card.pinned ? `Unpin ${title}` : `Pin ${title}`} title={card.pinned ? 'Pinned: stays until cleared' : 'Pin'}
      onClick={() => (card.pinned ? api.unpin(card.id) : api.pin(card.id))}><PinIcon /></button>
    <button type="button" className="stage-icon" aria-label={`Take ${title} off the stage`} title="Take off" onClick={() => api.remove(card.id)}><CloseIcon /></button>
  </>;
}

function Card({ card, facts, lit, onOpen }: { card: StageCard; facts: CardFacts | null; lit: boolean; onOpen(id: string): void }) {
  const api = useCallApi();
  if (!api) return null;
  if (card.kind === 'widget') return <WidgetStageCard card={card} lit={lit} />;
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
      <StageCardBody card={card} facts={facts} />
      {!facts && <p className="stage-card-sub">Not on the canvas any more.</p>}
    </article>
  );
}

/** A stage card's facts, drawn by the widget kit (docs/widget-kit.md); its frame shows the title. */
export function StageCardBody({ card, facts }: { card: StageCard; facts: CardFacts | null }) {
  const animate = useArrival(`stage:${card.id}:${card.ref ?? ''}`, card.touched);
  if (!facts || card.kind === 'widget') return null;
  // In a kit shell and block, as a widget on the stage is, so the kit's stage sizes, width rules and
  // motion apply; the stage card is the frame, so the shell draws no surface.
  return (
    <div className="wk-shell is-stage" data-arrive={animate ? '' : undefined}>
      <div className="wk-body"><div className={`wk-block is-${card.kind}`}>
        <CardView kind={card.kind} refId={card.ref} period={card.period} facts={facts} animate={animate} heading={false} />
      </div></div>
    </div>
  );
}

/** How long the light stays on what the call points at; matches --t-stage-light. */
export const STAGE_LIGHT_MS = 4000;

export function StageOverlay({ snapshot, layout, previews, now, onOpen }: { snapshot: Snapshot | null; layout: Layout | null; previews: readonly PreviewPin[]; now: number; onOpen(id: string): void }) {
  const api = useCallApi();
  const stage = useStage();
  const call = useCallState();
  const [, usageTick] = useState(0);
  useEffect(() => api?.onUsage(() => usageTick((n) => n + 1)), [api]);

  // The light: a rule on the lit target's selector, kept while it is lit. It goes out by itself
  // after STAGE_LIGHT_MS (the CSS fades it over the same time), or when the owner clicks it.
  const selector = stage.lit ? litSelector(stage.lit, previews) : null;
  useEffect(() => {
    if (!selector || !api) return;
    const style = document.createElement('style');
    style.dataset.voiceLight = '';
    style.textContent = `${selector} { box-shadow: 0 0 0 1px var(--stage-edge), 0 0 24px 2px var(--stage-glow), var(--card-shadow); animation: stage-light var(--t-stage-light) var(--ease-out) 1 forwards; }`;
    document.head.append(style);
    const out = () => api.unlight();
    const timer = setTimeout(out, STAGE_LIGHT_MS);
    const onDown = (e: PointerEvent) => { if (e.target instanceof Element && e.target.closest(selector)) out(); };
    document.addEventListener('pointerdown', onDown, true);
    return () => { style.remove(); clearTimeout(timer); document.removeEventListener('pointerdown', onDown, true); };
  }, [selector, api]);

  if (!api || stage.cards.length === 0) return null;
  const litCard = stage.lit?.kind === 'card' ? stage.lit.id : null;
  return (
    <aside className={`voice-stage${call.on ? ' is-live' : ''}`} aria-label="Stage" data-testid="voice-stage" data-no-pan="">
      {stage.cards.map((c) => (
        <Card key={c.id} card={c} lit={c.id === litCard || (stage.lit !== null && c.ref === stage.lit.id)}
          facts={factsFor(c, snapshot, layout, c.kind === 'usage' ? api.usageFor(c.period) : null, now)} onOpen={onOpen} />
      ))}
    </aside>
  );
}
