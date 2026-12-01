// The app's own cards (session, zone, usage, threads), from the same facts the voice hears
// (voice/stageFacts.ts), drawn in the kit: figures count, rows are kit rows with a state dot.
// Widgets draw them as blocks; the stage draws its own cards with them too (StageOverlay).
import type { CSSProperties } from 'react';
import type { Block } from '../../../../shared/widgets/schema.ts';
import type { SessionView } from '../../../../shared/types.ts';
import { stateLine } from '../../agui/sessions.ts';
import { useAgui } from '../../agui/useAgui.tsx';
import { factsFor, type CardFacts, type Fact } from '../../voice/stageFacts.ts';
import type { StageCard } from '../../voice/stage.ts';
import { NumText } from '../kit/Num.tsx';
import { Dot, Row, type Tone } from '../kit/Row.tsx';
import { useWidgetData } from '../data.tsx';
import { ChartBlock } from './chart.tsx';

type CardKind = 'session' | 'zone' | 'usage' | 'threads';
const FACT_TONE: Record<NonNullable<Fact['tone']>, Tone> = { needs: 'warn', live: 'ok', quiet: 'idle' };

/** A card's facts drawn in the kit. `heading` false when the frame already shows the title. */
export function CardView({ kind, refId, period, facts, animate, heading = true }: {
  kind: CardKind; refId: string | null; period: StageCard['period']; facts: CardFacts | null; animate: boolean; heading?: boolean;
}) {
  const data = useWidgetData();
  const agui = useAgui();
  if (!facts) return <p className="wk-fallback">Not on the canvas any more.</p>;
  const sessions = data?.snapshot?.sessions ?? [];
  const byId = (id: string): SessionView | undefined => sessions.find((s) => s.id === id);
  const open = (id: string) => void agui?.client.perform('open_panel', { panel: 'session', id });
  const figures = kind === 'zone' || kind === 'usage';
  return (
    <section className={`wk-card is-${kind}`}>
      {heading && <header className="wk-card-head"><h4 className="wk-card-title">{facts.title}</h4>{facts.sub && <p className="wk-sub">{facts.sub}</p>}</header>}
      {facts.facts.length > 0 && (figures ? (
        <dl className="wk-stats" data-n={facts.facts.length}>{facts.facts.map((f) => (
          <div key={f.label} className="wk-stat"><dt title={f.label}>{f.tone === 'needs' && f.value !== '0' && <Dot tone="warn" />}<span>{f.label}</span></dt>
            <dd><NumText text={f.value.split(' · ')[0]!} animate={animate} className="wk-metric" /></dd>
            {f.value.includes(' · ') && <span className="wk-stat-detail">{f.value.split(' · ').slice(1).join(' · ')}</span>}</div>
        ))}</dl>
      ) : (
        <dl className="wk-facts">{facts.facts.map((f) => {
          const s = kind === 'session' && f.label === 'State' && refId ? byId(refId) : undefined;
          const tone = s ? stateLine(s).tone as Tone : f.tone ? FACT_TONE[f.tone] : null;
          return (
            <div key={f.label} style={{ display: 'contents' }}>
              <dt>{f.label}</dt>
              <dd className={f.label === 'Branch' ? 'is-mono' : undefined}>{tone && <Dot tone={tone} />}{f.value}</dd>
            </div>
          );
        })}</dl>
      ))}
      {kind === 'usage' && <ChartBlock block={{ type: 'chart', kind: 'column', usage: period, unit: 'tokens' }} animate={animate} />}
      {facts.rows.length > 0 && (kind === 'threads' ? (
        <ul className="wk-threads">{facts.rows.map((r, i) => (
          <li key={r.id} style={{ '--i': i } as CSSProperties}><b>{r.label}</b><p>{r.detail}</p></li>
        ))}</ul>
      ) : (
        <ul className="wk-rows">{facts.rows.map((r, i) => {
          const s = byId(r.id);
          return (
            <li key={r.id} data-key={r.id} style={{ '--i': i } as CSSProperties}>
              <Row tone={s ? stateLine(s).tone as Tone : r.tone ? FACT_TONE[r.tone] : 'idle'} label={r.label} detail={r.detail}
                {...(s ? { onClick: () => open(r.id), title: 'Open its chat' } : {})} />
            </li>
          );
        })}</ul>
      ))}
    </section>
  );
}

export function CardBlock({ block, animate }: { block: Extract<Block, { type: CardKind }>; animate: boolean }) {
  const data = useWidgetData();
  const period = block.period ?? '7d';
  const card: StageCard = { id: block.type, kind: block.type, ref: block.id ?? null, period, pinned: false, touched: 0 };
  const facts = factsFor(card, data?.snapshot ?? null, data?.layout ?? null, block.type === 'usage' ? data?.usageFor?.(period) ?? null : null, data?.now ?? Date.now());
  return <CardView kind={block.type} refId={block.id ?? null} period={period} facts={facts} animate={animate} />;
}
