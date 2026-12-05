import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  compact, percent, totalTokens, usd, USAGE_PERIODS,
  type UsageDay, type UsagePeriod, type UsageRow, type UsageSummary, type UsageTotals,
} from '../../../shared/usage.ts';
import { QUOTA_PROVIDERS, quotaTime, subscriptionUsage } from '../../../shared/subscriptionUsage.ts';
import type { Provider } from '../../../shared/chat.ts';
import type { Accounts } from './useAccounts.ts';
import { profileBridge } from '../bridge.ts';
import { Picker } from '../chat/Composer.tsx';
import { errorText } from '../preview/BrowserTab.tsx';
import { CHART, dayTitle, layoutChart } from './usageChart.ts';

export const PERIOD_LABEL: Record<UsagePeriod, string> = { today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days', all: 'All time' };
const PERIOD_WORDS: Record<UsagePeriod, string> = { today: 'today', '7d': 'in the last 7 days', '30d': 'in the last 30 days', all: 'since the first chat on record' };
const periods = USAGE_PERIODS.map(id => ({ id, label: PERIOD_LABEL[id] }));
const BACKFILL_POLL_MS = 3000;

/** The period's summary, read again while the first scan of the transcripts is still running. */
export function useUsage(period: UsagePeriod) {
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      profileBridge.usage(period).then((s) => {
        if (!live) return;
        setSummary(s);
        setError(null);
        if (s.backfilling) timer = setTimeout(read, BACKFILL_POLL_MS);
      }, (err: unknown) => { if (live) setError(errorText(err)); });
    };
    read();
    return () => { live = false; clearTimeout(timer); };
  }, [period]);
  return { summary: summary?.period === period ? summary : null, stale: summary, error };
}

const BILLING: Record<UsageRow['billing'], string> = { plan: 'plan usage', api: 'API key, billed', mixed: 'plan and API key' };

function rowMeta(r: UsageRow): string | null {
  if (r.kind === 'work') return null;
  if (r.kind === 'orchestrator') return BILLING[r.billing];
  return r.detail ? `${r.detail} · ${BILLING[r.billing]}` : BILLING[r.billing];
}

function Cells({ t, share, tokens }: { t: UsageTotals; share: number; tokens: boolean }) {
  if (tokens) return (<>
    <td>{compact(t.input)}</td><td>{compact(t.output)}</td><td>{compact(t.cacheRead)}</td><td>{compact(t.cacheWrite)}</td>
  </>);
  return (<>
    <td>{t.turns.toLocaleString('en-US')}</td><td>{compact(totalTokens(t))}</td>
    <td className="us-cost">{usd(t.cost)}{t.unpriced > 0 && <span className="us-unpriced" title={`${compact(t.unpriced)} tokens of models without a price are not in the cost`}>*</span>}</td>
    <td><span className="us-share"><i aria-hidden="true"><b style={{ width: `${share * 100}%` }} /></i>{percent(share)}</span></td>
  </>);
}

function UsageTable({ s }: { s: UsageSummary }) {
  const [tokens, setTokens] = useState(false);
  const all = s.overhead.cost + s.work.cost;
  const groups = [
    { key: 'overhead', name: 'Agent canvas overhead', totals: s.overhead, rows: s.rows.filter(r => r.group === 'overhead') },
    { key: 'work', name: 'Work sessions', totals: s.work, rows: s.rows.filter(r => r.group === 'work') },
  ] as const;
  return (
    <>
      <header className="us-table-head">
        <h4 className="us-headline">Usage by source</h4>
        <div className="us-views" role="group" aria-label="Source metrics">
          <button type="button" aria-pressed={!tokens} onClick={() => setTokens(false)}>Costs</button>
          <button type="button" aria-pressed={tokens} onClick={() => setTokens(true)}>Tokens</button>
        </div>
      </header>
      <div className="us-table-scroll"><table className="us-table" aria-label="Usage by source">
        <thead>
          <tr>
            <th scope="col">Source</th>
            {(tokens ? ['Input', 'Output', 'Cache read', 'Cache write'] : ['Turns', 'Tokens', 'Est. cost', 'Share']).map(h => <th key={h} scope="col">{h}</th>)}
          </tr>
        </thead>
        {groups.map(g => (
          <tbody key={g.key} className={`us-${g.key}`}>
            <tr className="us-group">
              <th scope="rowgroup"><i className={`us-key is-${g.key}`} aria-hidden="true" />{g.name}</th>
              <Cells tokens={tokens} t={g.totals} share={all > 0 ? g.totals.cost / all : 0} />
            </tr>
            {g.rows.length === 0 ? (
              <tr className="us-none"><th scope="row" colSpan={5}>{g.key === 'overhead' ? 'The canvas agent and orchestrators used nothing in this period.' : 'No work sessions in this period.'}</th></tr>
            ) : g.rows.map(r => (
              <tr key={r.id}>
                <th scope="row">
                  <span className="us-name" title={r.kind === 'orchestrator' ? r.detail ?? undefined : undefined}>{r.label}</span>
                  {rowMeta(r) && <span className="us-meta">{rowMeta(r)}</span>}
                </th>
                <Cells tokens={tokens} t={r} share={r.share} />
              </tr>
            ))}
          </tbody>
        ))}
      </table></div>
    </>
  );
}

/** Total estimated spend and its overhead portion, on the same scale. */
export function UsageChart({ days, unit }: { days: UsageDay[]; unit: 'day' | 'week' }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(712);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => { if (e) setWidth(Math.round(e.contentRect.width)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const gradientId = useId();
  const chart = layoutChart(days, unit, width);
  const pick = useCallback((e: PointerEvent<SVGSVGElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left - CHART.left;
    const i = Math.floor(x / chart.slot);
    setActive(i >= 0 && i < days.length ? i : null);
  }, [chart.slot, days.length]);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    if (!days.length) return;
    e.preventDefault();
    const last = days.length - 1;
    setActive(a => e.key === 'Home' ? 0 : e.key === 'End' ? last
      : a === null ? last : Math.max(0, Math.min(last, a + (e.key === 'ArrowLeft' ? -1 : 1))));
  };
  const day = active === null ? null : days[active];
  const point = active === null ? null : chart.points[active];
  const line = (series: 'total' | 'overhead') => chart.points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p[series]}`).join(' ');
  const first = chart.points[0], last = chart.points.at(-1);
  const total = days.reduce((t, d) => t + d.overhead + d.work, 0);
  return (
    <div className="us-chart" ref={box} tabIndex={0} onKeyDown={key} onBlur={() => setActive(null)}
      onFocus={(e) => { if (days.length && e.target === e.currentTarget && e.currentTarget.matches(':focus-visible')) setActive(days.length - 1); }}
      role="group" aria-label={`Estimated cost per ${unit}: overhead and work. Arrow keys read each ${unit}; the table below has the totals.`}>
      <div className="us-plot-head">
        <h4 className="us-headline">Estimated cost by {unit}</h4>
        <ul className="us-legend" aria-hidden="true">
          <li><i className="us-key is-total" />Total</li><li><i className="us-key" />Overhead</li>
        </ul>
      </div>
      <svg width={width} height={CHART.height} onPointerMove={pick} onPointerLeave={() => setActive(null)} aria-hidden="true">
        <defs><linearGradient id={gradientId} x2="0" y2="1">
          <stop stopColor="var(--us-total)" stopOpacity=".16" /><stop offset="1" stopColor="var(--us-total)" stopOpacity="0" />
        </linearGradient></defs>
        {chart.ticks.map(t => (
          <g key={t.label} className="us-tick">
            <line x1={CHART.left} x2={width - CHART.right} y1={t.y} y2={t.y} />
            <text x={CHART.left - 8} y={t.y} dy="0.32em" textAnchor="end">{t.label}</text>
          </g>
        ))}
        {total > 0 && first && last && (<>
          <path fill={`url(#${gradientId})`} d={`${line('total')} L${last.x} ${chart.baseline} H${first.x} Z`} />
          <path className="us-trend is-total" d={line('total')} />
          <path className="us-trend is-overhead" d={line('overhead')} />
          {point && <line className="us-guide" x1={point.x} x2={point.x} y1={CHART.top} y2={chart.baseline} />}
          {chart.points.map((p, i) => (
            <g key={days[i]!.day}>
              {(days.length <= 8 || active === i) && <>
                <circle className="us-point is-total" cx={p.x} cy={p.total} r={active === i ? 4.5 : 3.25} />
                <circle className="us-point" cx={p.x} cy={p.overhead} r={active === i ? 4.5 : 3.25} />
              </>}
              {days.length <= 8 && chart.slot >= 58 && (days[i]!.work + days[i]!.overhead) > 0 &&
                <text className="us-daily-total" x={p.x} y={p.total - 8} textAnchor="middle">{usd(days[i]!.work + days[i]!.overhead)}</text>}
              {p.label && <text className="us-x" x={p.x} y={CHART.height - 4} textAnchor={p.alignEnd ? 'end' : 'middle'}>{p.label}</text>}
              <rect className="us-day-hit" x={p.x - chart.slot / 2} y={CHART.top} width={chart.slot} height={chart.baseline - CHART.top} fill="transparent" />
            </g>
          ))}
        </>)}
      </svg>
      {total === 0 && <p className="us-empty">No priced usage in this period.</p>}
      {day && point && total > 0 && (
        <div className="us-tip" role="status" style={{ left: Math.min(width - 150, Math.max(0, point.x - 75)) }}>
          <span className="us-tip-title">{dayTitle(day.day, unit)} · {usd(day.overhead + day.work)}</span>
          <span><i className="us-key is-overhead" /><b>{usd(day.overhead)}</b> overhead</span>
          <span><i className="us-key is-work" /><b>{usd(day.work)}</b> work</span>
        </div>
      )}
    </div>
  );
}

function TopTurns({ s, canOpen, onOpen }: { s: UsageSummary; canOpen(id: string): boolean; onOpen?(id: string): void }) {
  if (s.top.length === 0) return null;
  const when = (at: number) => new Date(at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <div className="us-top-turns">
      <h4 className="ms-label">Costliest overhead turns</h4>
      <ul>
        {s.top.map(t => {
          const body = (<>
            <span className="us-turn-title"><span className="us-name">{t.label}</span><span className="us-meta">{when(t.at)}</span></span>
            <span className="us-num">{compact(t.tokens)} tokens</span>
            <span className="us-num">{usd(t.cost)}</span>
          </>);
          return (
            <li key={`${t.session}-${t.at}`}>
              {onOpen && canOpen(t.session)
                ? <button type="button" className="us-turn" onClick={() => onOpen(t.session)} title="Open this chat">{body}</button>
                : <span className="us-turn" title={t.kind === 'agent' ? 'A canvas agent conversation: open it from the agent panel' : undefined}>{body}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export interface UsageSettingsProps {
  /** Whether a chat is a card the page can open; the canvas agent's conversations are not. */
  canOpen?(sessionId: string): boolean;
  onOpenChat?(sessionId: string): void;
}

function LocalUsage({ canOpen = () => false, onOpenChat }: UsageSettingsProps) {
  const [period, setPeriod] = useState<UsagePeriod>('7d');
  const { summary, stale, error } = useUsage(period);
  const s = summary ?? stale;
  return (
    <section className="us" aria-label="Local activity" aria-busy={summary === null && error === null}>
      <header className="pf-section-head us-head">
        <h4 className="us-headline">Activity on this Mac</h4>
        <Picker label="Usage period" value={period} options={periods} disabled={false} push
          onChange={(id) => { if ((USAGE_PERIODS as readonly string[]).includes(id)) setPeriod(id as UsagePeriod); }} />
      </header>
      {error !== null && <p className="pf-error" role="alert">Could not read the usage: {error}</p>}
      {s === null ? (error === null && <p className="pf-quiet">Reading the transcripts…</p>) : (<>
        <div className="pf-card us-card">
          <h4 className="us-headline">Agent canvas overhead {PERIOD_WORDS[s.period]}</h4>
          <dl className="us-metrics">
            <div><dt>Tokens</dt><dd>{compact(totalTokens(s.overhead))}</dd></div>
            <div><dt>Estimated cost</dt><dd>{usd(s.overhead.cost)}</dd></div>
            <div><dt>Share of total cost</dt><dd>{percent(s.share)}</dd></div>
          </dl>
          <p className="pf-quiet">Includes the canvas agent and project orchestrators. Work sessions account for {usd(s.work.cost)} in estimated cost.</p>
          {s.backfilling && <p className="pf-quiet" role="status">Reading earlier transcripts…</p>}
          {s.period !== 'today' && <UsageChart days={s.days} unit={s.dayUnit} />}
        </div>
        <div className="pf-card us-card">
          <UsageTable s={s} />
          <TopTurns s={s} canOpen={canOpen} onOpen={onOpenChat} />
        </div>
        <p className="pf-quiet us-note">
          Dollar estimates use API prices checked {s.pricesChecked}. Shares compare estimated costs across local sessions.
          Only the provider reports subscription usage.
        </p>
      </>)}
    </section>
  );
}

export function UsageSettings({ data, ...activity }: UsageSettingsProps & { data: Omit<Accounts, 'signOutClaude'> }) {
  const [expanded, setExpanded] = useState(false);
  const now = Date.now();
  return <section className="us" aria-labelledby="us-title">
    <header className="pf-section-head">
      <h3 className="pf-section-title" id="us-title">Usage</h3>
      <button className="t-btn outline" type="button" onClick={data.refresh} disabled={data.loading}>
        {data.loading ? 'Refreshing…' : 'Refresh'}
      </button>
    </header>
    <p className="pf-quiet">Subscription limits are shared across chats. Each window resets independently.</p>
    {data.error && <p className="pf-error" role="alert">Could not refresh subscription usage.</p>}
    {data.readAt !== null && <p className="pf-quiet">Checked {quotaTime(data.readAt)} local</p>}
    {(Object.keys(QUOTA_PROVIDERS) as Provider[]).map(provider => {
      const quota = subscriptionUsage(data.accounts?.[provider], data.readAt, now, !!data.error);
      return <section key={provider} className={`pf-panel us-quota is-${provider}`} aria-label={QUOTA_PROVIDERS[provider] + ' subscription'}>
        <header className="pf-panel-head"><i className="pf-mark" aria-hidden="true" /><h4>{QUOTA_PROVIDERS[provider]}</h4></header>
        {quota.rows.map((row, i) => <div className="us-quota-row" key={i}>
          <span>{row.label}</span><strong>{row.value}</strong><small>{row.timing}</small>
        </div>)}
        {quota.notice && <p className="pf-quiet">{!data.accounts && data.loading ? 'Reading usage…' : quota.notice}</p>}
        {quota.advice && <p className="us-quota-advice">{quota.advice}</p>}
      </section>;
    })}
    <details className="us-history" onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary>Local token activity and API cost estimates</summary>
      {expanded && <LocalUsage {...activity} />}
    </details>
  </section>;
}
