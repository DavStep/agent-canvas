// The canvas agent's generative widgets (docs/agui.md): a card of typed blocks from the catalogue
// in shared/agui/widgets.ts, drawn in the chat (in place of render_widget's tool row) and on the
// stage. Only known block types draw; anything else draws as a line of text. Bound blocks read
// the live snapshot, so they change as the canvas does.
//
// Chart marks follow voicestage's widget spec (docs/widget-spec.md) by snek-git, used with
// permission. See NOTICE.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Layout, Snapshot } from '../../../shared/types.ts';
import type { UsagePeriod, UsageSummary } from '../../../shared/usage.ts';
import type { Block, Widget, WidgetAction } from '../../../shared/agui/widgets.ts';
import { boardImageUrl } from '../../../shared/boardItems.ts';
import type { ToolItem } from '../chat/items/ToolRow.tsx';
import { Markdown } from '../chat/Markdown.tsx';
import { DiffView } from '../chat/DiffView.tsx';
import { factsFor } from '../voice/stageFacts.ts';
import type { StageCard } from '../voice/stage.ts';
import { useCallApi } from '../voice/useCall.tsx';
import { describeWrite } from '../voice/consent.ts';
import { matchSessions, stateLine } from './sessions.ts';
import { useAgui, useWidget } from './useAgui.tsx';

/** What widgets read of the app, and how a button reaches it. App.tsx provides it. */
export interface WidgetData {
  snapshot: Snapshot | null;
  layout: Layout | null;
  now: number;
  /** Sends text to the canvas agent as the owner's message. */
  ask(text: string): void;
  /** Settings → Usage for a period (null while it is read). Left out, the voice call's read is used. */
  usageFor?(period: UsagePeriod): UsageSummary | null;
}
const WidgetDataContext = createContext<WidgetData | null>(null);
export const useWidgetData = (): WidgetData | null => useContext(WidgetDataContext);
export function WidgetDataProvider({ value, children }: { value: WidgetData; children?: ReactNode }) {
  // Without its own usage read (the app), widgets use the call's, and redraw when it arrives.
  const call = useCallApi();
  const [usageTick, setUsageTick] = useState(0);
  useEffect(() => (value.usageFor || !call ? undefined : call.onUsage(() => setUsageTick((n) => n + 1))), [call, value.usageFor]);
  const data = useMemo<WidgetData>(() => (value.usageFor || !call ? value : { ...value, usageFor: (p) => call.usageFor(p) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [value, call, usageTick]);
  return <WidgetDataContext.Provider value={data}>{children}</WidgetDataContext.Provider>;
}

/** Block types this page knows; anything else is drawn as text. */
const KNOWN = new Set(['status', 'table', 'chart', 'files', 'gallery', 'timeline', 'stats', 'actions', 'text', 'session', 'zone', 'usage', 'threads']);

/** render_widget's tool, on Claude (`mcp__canvas__render_widget`) or Codex (`canvas/render_widget`). */
export const isWidgetTool = (item: Pick<ToolItem, 'name'>): boolean => /(^|__|\/)render_widget$/.test(item.name);
/** The widget id the tool answered with ("widget:w-1a2b3c4d …"). */
export const widgetIdOf = (output: string | null): string | null => /\bwidget:(w-[a-z0-9-]+)/.exec(output ?? '')?.[1] ?? null;

/** The widget in the chat: a placeholder while it is made, then the card, or its text. */
export function ChatWidget({ item }: { item: ToolItem }) {
  const id = widgetIdOf(item.output);
  const widget = useWidget(id);
  if (item.status === 'running' || item.status === 'waiting') return <div className="agui-widget is-pending" data-testid="agui-widget-pending" aria-busy="true"><div className="agui-skeleton" /></div>;
  if (!widget) return <div className="agui-widget is-text" data-testid="agui-widget-text"><p>{(item.output ?? '').replace(/^widget:\S+\s*/, '') || 'A widget that is no longer available.'}</p></div>;
  return <WidgetCard widget={widget} place="chat" />;
}

export function WidgetCard({ widget, place, header }: { widget: Widget; place: 'chat' | 'stage' | 'ghost'; header?: ReactNode }) {
  return (
    <article className={`agui-widget is-${place}`} data-widget-id={widget.id} data-testid="agui-widget" aria-label={widget.title ?? 'Widget'}>
      {(widget.title || header) && <header className="agui-widget-top">{widget.title && <h3>{widget.title}</h3>}{header}</header>}
      {widget.blocks.map((b, i) => <BlockView key={i} block={b} />)}
    </article>
  );
}

/** One block of the catalogue (also drawn by a session's artifacts, web/src/artifacts). */
export function BlockView({ block }: { block: Block }) {
  if (!block || typeof block !== 'object' || !KNOWN.has((block as { type?: string }).type ?? '')) {
    return <p className="agui-fallback">{(block as { title?: string })?.title ?? 'A block this version cannot show.'}</p>;
  }
  const title = 'title' in block && block.title ? <h4 className="agui-block-title">{block.title}</h4> : null;
  switch (block.type) {
    case 'status': return <>{title}<StatusBlock block={block} /></>;
    case 'table': return <>{title}<TableBlock block={block} /></>;
    case 'chart': return <>{title}<ChartBlock block={block} /></>;
    case 'files': return <>{title}<FilesBlock block={block} /></>;
    case 'gallery': return <>{title}<GalleryBlock block={block} /></>;
    case 'timeline': return <>{title}<TimelineBlock block={block} /></>;
    case 'stats': return <>{title}<dl className="agui-stats">{block.items.map((s, i) => (
      <div key={i} className={s.tone ? `is-${s.tone}` : undefined}><dt>{s.label}</dt><dd>{s.value}</dd>{s.detail && <span>{s.detail}</span>}</div>
    ))}</dl></>;
    case 'actions': return <>{title}<ActionsBlock block={block} /></>;
    case 'text': return <div className="agui-text"><Markdown text={block.markdown} /></div>;
    default: return <CardBlock block={block} />;
  }
}

// ---- bound cards: the stage's own facts ----

function CardBlock({ block }: { block: Extract<Block, { type: 'session' | 'zone' | 'usage' | 'threads' }> }) {
  const data = useContext(WidgetDataContext);
  const card: StageCard = { id: block.type, kind: block.type, ref: block.id ?? null, period: block.period ?? '7d', pinned: false, touched: 0 };
  const facts = factsFor(card, data?.snapshot ?? null, data?.layout ?? null, block.type === 'usage' ? data?.usageFor?.(card.period) ?? null : null, data?.now ?? Date.now());
  if (!facts) return <p className="agui-fallback">Not on the canvas any more.</p>;
  return (
    <section className="agui-card-block">
      <h4 className="agui-block-title">{facts.title}</h4>
      {facts.sub && <p className="agui-sub">{facts.sub}</p>}
      {facts.facts.length > 0 && <dl className="stage-facts">{facts.facts.map((f) => <div key={f.label} className={f.tone ? `is-${f.tone}` : undefined}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>}
      {facts.rows.length > 0 && <ul className="stage-rows">{facts.rows.map((r) => <li key={r.id} className={r.tone ? `is-${r.tone}` : undefined}><span className="stage-row-label">{r.label}</span><span className="stage-row-detail">{r.detail}</span></li>)}</ul>}
    </section>
  );
}

// ---- status list ----

function StatusBlock({ block }: { block: Extract<Block, { type: 'status' }> }) {
  const data = useContext(WidgetDataContext);
  const agui = useAgui();
  const open = (id: string) => void agui?.client.perform('open_panel', { panel: 'session', id });
  const rows = block.sessions
    ? matchSessions(data?.snapshot?.sessions ?? [], data?.layout ?? null, block.sessions).map((s) => {
      const st = stateLine(s);
      return { key: s.id, label: s.name || 'Untitled session', detail: st.word + (s.activity ? ` · ${s.activity}` : ''), tone: st.tone as string, session: s.id };
    })
    : (block.items ?? []).map((r, i) => ({ key: String(i), label: r.label, detail: r.detail ?? '', tone: r.tone ?? 'idle', session: r.session ?? null }));
  if (rows.length === 0) return <p className="agui-empty">{block.sessions ? 'None right now.' : 'Nothing to show.'}</p>;
  return (
    <ul className="agui-status" data-live={block.sessions ? '' : undefined}>
      {rows.map((r) => (
        <li key={r.key} className={`is-${r.tone}`}>
          <span className="agui-dot" aria-hidden="true" />
          {r.session ? <button type="button" className="agui-row-label" onClick={() => open(r.session!)} title="Open its chat">{r.label}</button> : <span className="agui-row-label">{r.label}</span>}
          <span className="agui-row-detail">{r.detail}</span>
        </li>
      ))}
    </ul>
  );
}

// ---- table ----

function TableBlock({ block }: { block: Extract<Block, { type: 'table' }> }) {
  const numeric = new Set(block.numeric ?? block.columns.map((_, i) => i).filter((i) => block.rows.length > 0 && block.rows.every((r) => typeof r[i] === 'number')));
  return (
    <div className="agui-table-wrap">
      <table className="agui-table">
        <thead><tr>{block.columns.map((c, i) => <th key={i} className={numeric.has(i) ? 'is-num' : undefined}>{c}</th>)}</tr></thead>
        <tbody>{block.rows.map((r, j) => <tr key={j}>{block.columns.map((_, i) => <td key={i} className={numeric.has(i) ? 'is-num' : undefined}>{fmt(r[i])}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const fmt = (v: unknown): string => (typeof v === 'number' ? (Math.abs(v) >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 1 }) : String(Math.round(v * 100) / 100)) : v == null ? '' : String(v));
const short = (v: number): string => (Math.abs(v) >= 1e6 ? `${Math.round(v / 1e5) / 10}M` : Math.abs(v) >= 1e3 ? `${Math.round(v / 100) / 10}K` : fmt(v));

// ---- charts ----

const W = 320;
const H = 140;
const PAD = { top: 16, right: 8, bottom: 22, left: 8 };

function ChartBlock({ block }: { block: Extract<Block, { type: 'chart' }> }) {
  const data = useContext(WidgetDataContext);
  const [hover, setHover] = useState<number | null>(null);
  const unit = block.unit ? ` ${block.unit}` : '';
  // Bound: tokens by day from Settings → Usage.
  const usage = block.usage ? data?.usageFor?.(block.usage) ?? null : null;
  const items = useMemo(() => {
    if (block.usage) return (usage?.days ?? []).map((d): { label: string; value: number; display?: string } => ({ label: d.day.slice(5), value: d.work + d.overhead }));
    return block.items ?? [];
  }, [block.usage, block.items, usage]);
  const categories = block.categories ?? items.map((i) => i.label);
  const series = block.series ?? (items.length ? [{ label: block.title ?? 'Value', values: items.map((i) => i.value) }] : []);

  if (block.usage && !usage) return <p className="agui-empty">Loading usage…</p>;
  if (block.kind === 'donut') return <Donut items={items} unit={unit} />;
  if (block.kind === 'bar') {
    const max = Math.max(1e-9, ...items.map((i) => Math.abs(i.value)));
    return (
      <ul className="agui-bars" role="list">
        {items.map((it, i) => (
          <li key={i}><span className="agui-bar-label">{it.label}</span>
            <span className="agui-bar-track"><span className="agui-bar" style={{ width: `${Math.max(2, (Math.abs(it.value) / max) * 100)}%` }} /></span>
            <span className="agui-bar-value">{(it as { display?: string }).display ?? `${short(it.value)}${unit}`}</span></li>
        ))}
      </ul>
    );
  }
  const all = series.flatMap((s) => s.values);
  const max = Math.max(1e-9, ...all, 0);
  const min = Math.min(0, ...all);
  const n = Math.max(1, categories.length);
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + plotH - ((v - min) / (max - min || 1)) * plotH;
  const slot = plotW / n;
  const x = (i: number) => PAD.left + slot * i + slot / 2;
  const tip = hover !== null ? `${categories[hover] ?? ''}: ${series.map((s) => `${series.length > 1 ? `${s.label} ` : ''}${short(s.values[hover] ?? 0)}${unit}`).join(', ')}` : null;
  return (
    <figure className="agui-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${block.kind} chart${block.title ? `: ${block.title}` : ''}`} onPointerLeave={() => setHover(null)}>
        {[0.25, 0.5, 0.75].map((g) => <line key={g} className="agui-grid" x1={PAD.left} x2={W - PAD.right} y1={PAD.top + plotH * g} y2={PAD.top + plotH * g} />)}
        <line className="agui-axis" x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} />
        {block.kind === 'column' && series.map((s, si) => {
          // Columns: 55% of the slot, 48 at most, split between series; top corners round.
          const colW = Math.min(48, slot * 0.55) / series.length;
          return s.values.map((v, i) => {
            const cx = x(i) - (colW * series.length) / 2 + colW * si;
            const top = Math.min(y(v), y(0));
            return <rect key={`${si}-${i}`} className={`agui-mark s${si}${hover === i ? ' is-hover' : ''}`} x={cx} y={top} width={Math.max(1, colW - 1)} height={Math.max(1, Math.abs(y(v) - y(0)))} rx={Math.min(4, colW / 3)} />;
          });
        })}
        {block.kind === 'line' && series.map((s, si) => (
          <g key={si} className={`agui-line s${si}`}>
            <polyline points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
            {s.values.length > 0 && <circle cx={x(s.values.length - 1)} cy={y(s.values[s.values.length - 1]!)} r={4} />}
          </g>
        ))}
        {categories.map((c, i) => (n <= 8 || i === 0 || i === n - 1 || i % Math.ceil(n / 6) === 0)
          ? <text key={i} className="agui-tick" x={x(i)} y={H - 6} textAnchor="middle">{c}</text> : null)}
        {categories.map((_, i) => <rect key={`hit-${i}`} className="agui-hit" x={PAD.left + slot * i} y={0} width={slot} height={H} onPointerEnter={() => setHover(i)} />)}
      </svg>
      <figcaption className="agui-chart-foot">
        {series.length > 1 && <span className="agui-legend">{series.map((s, si) => <span key={si}><i className={`s${si}`} />{s.label}</span>)}</span>}
        <span className="agui-tip" aria-live="polite">{tip ?? (series.length === 1 && series[0]!.values.length ? `Last ${short(series[0]!.values[series[0]!.values.length - 1]!)}${unit}` : '')}</span>
      </figcaption>
    </figure>
  );
}

function Donut({ items, unit }: { items: { label: string; value: number; display?: string }[]; unit: string }) {
  const total = items.reduce((a, i) => a + Math.max(0, i.value), 0) || 1;
  const r = 46;
  const c = 2 * Math.PI * r;
  let at = 0;
  return (
    <figure className="agui-donut">
      <svg viewBox="0 0 120 120" role="img" aria-label="Donut chart">
        <circle className="agui-donut-track" cx="60" cy="60" r={r} />
        {items.map((it, i) => {
          const len = (Math.max(0, it.value) / total) * c;
          // A 2px gap in the card's colour between parts.
          const el = <circle key={i} className={`agui-donut-part s${i % 6}`} cx="60" cy="60" r={r} strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-at} />;
          at += len;
          return el;
        })}
        <text x="60" y="58" textAnchor="middle" className="agui-donut-total">{short(total)}</text>
        <text x="60" y="74" textAnchor="middle" className="agui-donut-label">{unit.trim() || 'total'}</text>
      </svg>
      <ul className="agui-legend-rows">{items.map((it, i) => <li key={i}><i className={`s${i % 6}`} />{it.label}<span>{it.display ?? `${Math.round((Math.max(0, it.value) / total) * 100)}%`}</span></li>)}</ul>
    </figure>
  );
}

// ---- files, gallery, timeline ----

function FilesBlock({ block }: { block: Extract<Block, { type: 'files' }> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="agui-files">
      <ul>{block.files.map((f) => (
        <li key={f.path}><span className="agui-path" title={f.path}>{f.path}</span>
          {f.status && <span className="agui-file-status">{f.status}</span>}
          {(f.added !== undefined || f.removed !== undefined) && <span className="agui-delta"><b className="is-add">+{f.added ?? 0}</b> <b className="is-del">−{f.removed ?? 0}</b></span>}</li>
      ))}</ul>
      {block.diff && <>
        <button type="button" className="agui-link" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? 'Hide the diff' : 'Show the diff'}</button>
        {open && <DiffView diff={{ path: block.files[0]?.path ?? 'diff', unified: block.diff, added: block.files.reduce((a, f) => a + (f.added ?? 0), 0), removed: block.files.reduce((a, f) => a + (f.removed ?? 0), 0) }} showPath={false} />}
      </>}
    </div>
  );
}

function GalleryBlock({ block }: { block: Extract<Block, { type: 'gallery' }> }) {
  const data = useContext(WidgetDataContext);
  const agui = useAgui();
  const items = data?.layout?.items ?? [];
  return (
    <ul className="agui-gallery">
      {block.images.map((im) => {
        const item = items.find((i) => i.id === im.item);
        return (
          <li key={im.item}>
            {item ? <button type="button" onClick={() => void agui?.client.perform('navigate_board', { kind: 'image', id: item.id })} title="Show it on the board">
              <img src={boardImageUrl(item, 'thumb')} alt={im.caption ?? item.caption ?? ''} loading="lazy" />
            </button> : <span className="agui-missing">Not on the board</span>}
            {im.caption && <span className="agui-caption">{im.caption}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function TimelineBlock({ block }: { block: Extract<Block, { type: 'timeline' }> }) {
  const data = useContext(WidgetDataContext);
  const s = block.session ? data?.snapshot?.sessions.find((x) => x.id === block.session) ?? null : null;
  let steps = block.steps ?? [];
  if (block.session) {
    if (!s) return <p className="agui-fallback">That session is not on the canvas any more.</p>;
    // The run so far, live: its prompt, its latest steps, and where it is now.
    const st = stateLine(s);
    steps = [
      { label: s.lastPrompt ? `Asked: ${s.lastPrompt.slice(0, 80)}` : 'Started', status: 'done' as const },
      ...(s.recentSteps ?? []).map((r) => ({ label: r.label, status: r.status === 'failed' ? 'failed' as const : r.status === 'running' ? 'active' as const : 'done' as const })),
      { label: s.state === 'working' ? (s.activity ?? 'Working') : st.word, status: s.interruption ? 'failed' as const : s.state === 'working' || st.tone === 'warn' ? 'active' as const : 'done' as const },
    ];
  }
  const p = block.progress;
  return (
    <div className="agui-timeline" data-live={block.session ? '' : undefined}>
      {p && <div className="agui-progress" role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done}><span style={{ width: `${Math.min(100, (p.done / p.total) * 100)}%` }} /><em>{p.done} of {p.total}</em></div>}
      <ol>{steps.map((st, i) => <li key={i} className={`is-${st.status}`}><span className="agui-dot" aria-hidden="true" /><span>{st.label}</span>{'detail' in st && st.detail && <small>{st.detail}</small>}</li>)}</ol>
    </div>
  );
}

// ---- buttons ----

/** Tools that change things, from the realtime voice's list (each carries its `write` flag). */
let writes: Promise<Set<string>> | null = null;
const writeTools = (): Promise<Set<string>> => {
  writes ??= (window.canvasVoice?.tools() ?? Promise.resolve([])).then((ts) => new Set(ts.filter((t) => t.write).map((t) => t.name))).catch(() => new Set<string>());
  return writes;
};

function ActionsBlock({ block }: { block: Extract<Block, { type: 'actions' }> }) {
  const data = useContext(WidgetDataContext);
  const agui = useAgui();
  const [asking, setAsking] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(a: WidgetAction, confirmed: boolean): Promise<string> {
    const c = agui?.client;
    switch (a.kind) {
      case 'open_session': return (await c?.perform('open_panel', { panel: 'session', id: a.id }))?.text ?? '';
      case 'point_at': {
        await c?.perform('navigate_board', { kind: a.target, id: a.id });
        return (await c?.perform('light', { items: [{ kind: a.target, id: a.id }] }))?.text ?? '';
      }
      case 'open_panel': return (await c?.perform('open_panel', { panel: a.panel, id: a.id, section: a.section }))?.text ?? '';
      case 'navigate_board': return (await c?.perform('navigate_board', a.target === 'fit' ? { fit: true } : { kind: a.target, id: a.id }))?.text ?? '';
      case 'ask': data?.ask(a.text); return 'Sent.';
      case 'tool': {
        if (!window.canvasVoice) return 'Not available here.';
        const r = await window.canvasVoice.runTool(a.name, a.args ?? {}, confirmed);
        return r.text;
      }
    }
  }

  async function press(i: number): Promise<void> {
    const it = block.items[i]!;
    const needs = it.confirm === true || (it.action.kind === 'tool' && (await writeTools()).has(it.action.name)) || (it.action.kind === 'tool' && !(await knownTool(it.action.name)));
    if (needs && asking !== i) { setAsking(i); setNote(null); return; }
    setAsking(null);
    setBusy(true);
    try { setNote(await run(it.action, true)); } catch (e) { setNote(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  const asked = asking !== null ? block.items[asking]! : null;
  return (
    <div className="agui-actions">
      <div className="agui-buttons">
        {block.items.map((it, i) => (
          <button key={i} type="button" disabled={busy} className={`agui-btn is-${it.tone ?? (i === 0 ? 'primary' : 'neutral')}`} onClick={() => void press(i)}>{it.label}</button>
        ))}
      </div>
      {asked && (
        <div className="agui-confirm" role="alertdialog" aria-label="Confirm">
          <span>{asked.action.kind === 'tool' ? `${describeWrite(asked.action.name, asked.action.args ?? {})}?` : `${asked.label}?`}</span>
          <button type="button" className="agui-btn is-primary" onClick={() => void press(asking!)}>Confirm</button>
          <button type="button" className="agui-btn is-neutral" onClick={() => setAsking(null)}>Cancel</button>
        </div>
      )}
      {note && <p className="agui-note" role="status">{note}</p>}
    </div>
  );
}

let known: Promise<Set<string>> | null = null;
const knownTool = async (name: string): Promise<boolean> => {
  known ??= (window.canvasVoice?.tools() ?? Promise.resolve([])).then((ts) => new Set(ts.map((t) => t.name))).catch(() => new Set<string>());
  return (await known).has(name);
};
