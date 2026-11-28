// What a stage card shows, worked out from the app's own data, never from the voice's words. The
// same facts go back to the voice when it puts the card up, so what it says is what the owner
// sees ("the model never writes a number", voicestage's LESSONS.md).
import type { Layout, SessionView, Snapshot } from '../../../shared/types.ts';
import type { OpenThread } from '../../../shared/threads.ts';
import type { UsagePeriod, UsageSummary } from '../../../shared/usage.ts';
import { ago } from '../ago.ts';
import type { StageCard } from './stage.ts';

export interface Fact { label: string; value: string; tone?: 'needs' | 'live' | 'quiet' }
export interface CardFacts {
  title: string;
  /** A line under the title. */
  sub: string | null;
  facts: Fact[];
  /** A short list (a zone's sessions, the open threads). */
  rows: { id: string; label: string; detail: string; tone?: Fact['tone'] }[];
  /** For the usage card: the days' estimated cost, overhead and work. */
  bars?: UsageSummary['days'];
}

const PERIOD: Record<UsagePeriod, string> = { today: 'today', '7d': 'the last 7 days', '30d': 'the last 30 days', all: 'all time' };

export function stateWords(s: Pick<SessionView, 'state' | 'need' | 'interruption'>): { word: string; tone: Fact['tone'] } {
  if (s.interruption) return { word: s.interruption.reason === 'limit' ? 'Stopped by a usage limit' : 'Interrupted', tone: 'needs' };
  if (s.state === 'needs_you') return { word: s.need === 'reply' ? 'Replied' : s.need === 'permission' ? 'Needs your approval' : s.need === 'question' ? 'Has a question' : 'Needs you', tone: s.need === 'reply' ? 'live' : 'needs' };
  if (s.state === 'working') return { word: 'Working', tone: 'live' };
  return { word: s.state === 'idle' ? 'Idle' : 'Unknown', tone: 'quiet' };
}

const zoneName = (layout: Layout | null, id: string) => layout?.zones.find((z) => z.id === id)?.name ?? id.replace(/^(folder|custom):/, '');
const zoneIdOf = (layout: Layout | null, s: SessionView) => layout?.assignments[s.id] ?? `folder:${s.folder}`;
const clip = (t: string | null | undefined, n: number) => {
  const s = (t ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
};
const money = (usd: number) => (usd >= 100 ? `$${Math.round(usd)}` : usd >= 1 ? `$${usd.toFixed(2)}` : usd > 0 ? `${Math.max(1, Math.round(usd * 100))}¢` : '$0');

export function sessionFacts(s: SessionView, layout: Layout | null, now: number): CardFacts {
  const st = stateWords(s);
  return {
    title: s.name || '(untitled)',
    sub: zoneName(layout, zoneIdOf(layout, s)),
    facts: [
      { label: 'State', value: `${st.word} · ${ago(s.stateSince, now)}`, tone: st.tone },
      ...(s.activity ? [{ label: 'Doing', value: clip(s.activity, 80) }] : []),
      ...(s.branch ? [{ label: 'Branch', value: s.branch }] : []),
      ...(s.lastAnswer ? [{ label: 'Last answer', value: clip(s.lastAnswer, 160) }] : []),
    ],
    rows: [],
  };
}

export function zoneFacts(zoneId: string, snapshot: Pick<Snapshot, 'sessions'>, layout: Layout | null, now: number): CardFacts {
  const sessions = snapshot.sessions.filter((s) => zoneIdOf(layout, s) === zoneId);
  const rank = (s: SessionView) => (s.state === 'needs_you' ? 0 : s.state === 'working' ? 1 : 2);
  const sorted = [...sessions].sort((a, b) => rank(a) - rank(b) || b.stateSince - a.stateSince);
  const need = sessions.filter((s) => s.state === 'needs_you').length;
  const working = sessions.filter((s) => s.state === 'working').length;
  return {
    title: zoneName(layout, zoneId),
    sub: `${sessions.length} session${sessions.length === 1 ? '' : 's'}`,
    facts: [
      { label: 'Need you', value: String(need), tone: need > 0 ? 'needs' : 'quiet' },
      { label: 'Working', value: String(working), tone: working > 0 ? 'live' : 'quiet' },
    ],
    rows: sorted.slice(0, 6).map((s) => {
      const st = stateWords(s);
      return { id: s.id, label: s.name || '(untitled)', detail: `${st.word} · ${ago(s.stateSince, now)}`, tone: st.tone };
    }),
  };
}

export function usageFacts(u: UsageSummary | null, period: UsagePeriod): CardFacts {
  if (!u) return { title: `Usage, ${PERIOD[period]}`, sub: 'Reading…', facts: [], rows: [] };
  const overhead = u.rows.filter((r) => r.group === 'overhead').reduce((n, r) => n + r.cost, 0);
  const work = u.rows.filter((r) => r.group === 'work').reduce((n, r) => n + r.cost, 0);
  const total = overhead + work;
  return {
    title: `Usage, ${PERIOD[period]}`,
    sub: 'Estimated at API prices',
    facts: [
      { label: 'Total', value: money(total) },
      { label: 'Agent canvas’s own agents', value: `${money(overhead)}${total > 0 ? ` · ${Math.round((overhead / total) * 100)}%` : ''}` },
      { label: 'Work sessions', value: money(work) },
    ],
    rows: [],
    bars: u.days,
  };
}

export function threadsFacts(threads: readonly OpenThread[]): CardFacts {
  return {
    title: 'Open threads',
    sub: threads.length === 0 ? 'Nothing left hanging' : `${threads.length} question${threads.length === 1 ? '' : 's'} left open`,
    facts: [],
    rows: threads.slice(0, 6).map((t) => ({ id: t.id, label: t.title, detail: clip(t.question, 90) })),
  };
}

/** A card's facts from what the app has now; usage comes from its own read (null until back). */
export function factsFor(card: StageCard, snapshot: Snapshot | null, layout: Layout | null, usage: UsageSummary | null, now: number): CardFacts | null {
  if (!snapshot) return null;
  switch (card.kind) {
    case 'session': {
      const s = snapshot.sessions.find((x) => x.id === card.ref);
      return s ? sessionFacts(s, layout, now) : null;
    }
    case 'zone': return card.ref ? zoneFacts(card.ref, snapshot, layout, now) : null;
    case 'usage': return usageFacts(usage, card.period);
    case 'threads': return threadsFacts(snapshot.openThreads ?? []);
    case 'widget': return null; // drawn from the AG-UI state (web/src/agui/Widget.tsx)
  }
}

/** The facts as the voice gets them back. */
export function factsText(f: CardFacts): string {
  const facts = f.facts.map((x) => `${x.label}: ${x.value}`);
  const rows = f.rows.map((r) => `${r.label} (${r.detail})`);
  return [f.title, f.sub, ...facts, ...(rows.length ? [`Rows: ${rows.join('; ')}`] : [])].filter(Boolean).join('. ');
}
