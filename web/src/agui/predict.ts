// Predictive UI (docs/agui.md): what the owner is about to ask, guessed from what they are typing
// (or saying), so the screen can show it before they send. Local rules only, first match wins; a
// zone or project name narrows any of them. The answer is a ghost: things to light softly, a
// zone to glide to, a stage card to preview, sessions to suggest. It never changes anything.
import type { Ghost } from '../../../shared/agui/uiState.ts';
import { targetKey } from '../../../shared/agui/uiState.ts';
import type { Widget } from '../../../shared/agui/widgets.ts';
import type { Layout, SessionView } from '../../../shared/types.ts';
import { matchSessions } from './sessions.ts';

export interface PredictContext {
  sessions: readonly SessionView[];
  layout: Layout | null;
}

const MIN_CHARS = 3;
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter(Boolean);

export const RULES = {
  open: /^\s*(open|show( me)?|go to|jump to|switch to|take me to)\s+(the\s+)?(.{2,})$/i,
  interrupted: /\b(cut ?off|interrupt\w*|stopped|limits?|hit (a|the) limit|crash\w*|died|killed|broke\w*)\b/i,
  needs: /\b(needs? (me|you|my)|waiting( on| for)?( me)?|approv\w*|blocked|permission\w*|my (turn|attention))\b/i,
  usage: /\b(usage|cost\w*|spen[dt]\w*|tokens?|budget|how much)\b/i,
  working: /\b(working|running|busy|in progress|active)\b/i,
} as const;

/** The usage period the words name. */
export function periodOf(text: string): 'today' | '7d' | '30d' | 'all' {
  if (/\btoday\b/i.test(text)) return 'today';
  if (/\b(month|30 ?d(ays)?)\b/i.test(text)) return '30d';
  if (/\b(all[- ]time|ever|total)\b/i.test(text)) return 'all';
  return '7d';
}

/** A zone named in the text: its whole name as words, four letters at least. Longest wins. */
export function zoneIn(text: string, layout: Layout | null): { id: string; name: string } | null {
  if (!layout) return null;
  const t = ` ${words(text).join(' ')} `;
  const hits = layout.zones.filter((z) => z.hiddenAt === undefined && z.name.trim().length >= 4 && t.includes(` ${words(z.name).join(' ')} `));
  hits.sort((a, b) => b.name.length - a.name.length);
  return hits[0] ? { id: hits[0].id, name: hits[0].name } : null;
}

/** Sessions and zones whose names match a fragment ("open the login fix"), best first. */
export function suggestionsFor(fragment: string, ctx: PredictContext): Ghost['suggestions'] {
  const want = words(fragment).filter((w) => w.length > 1 && !['the', 'a', 'an', 'session', 'chat', 'zone', 'one'].includes(w));
  if (want.length === 0) return [];
  const score = (name: string): number => {
    const have = words(name);
    let n = 0;
    for (const w of want) if (have.some((h) => h.startsWith(w) || (w.length >= 4 && h.includes(w)))) n++;
    return n / want.length;
  };
  const pool = [
    ...ctx.sessions.filter((s) => s.name).map((s) => ({ key: targetKey('session', s.id), kind: 'session' as const, id: s.id, label: s.name, score: score(s.name) + 0.01 })),
    ...(ctx.layout?.zones ?? []).filter((z) => z.hiddenAt === undefined).map((z) => ({ key: targetKey('zone', z.id), kind: 'zone' as const, id: z.id, label: z.name, score: score(z.name) })),
  ];
  return pool.filter((p) => p.score >= 0.5).sort((a, b) => b.score - a.score).slice(0, 3).map(({ score: _s, ...p }) => p);
}

const card = (title: string, blocks: Widget['blocks']): Widget => ({ id: 'ghost', title, blocks, at: 0 });

export function predict(text: string, ctx: PredictContext, source: Ghost['source'] = 'typing'): Ghost | null {
  const t = text.trim();
  if (t.length < MIN_CHARS || t.startsWith('/')) return null;
  const zone = zoneIn(t, ctx.layout);
  const inZone = zone ? { zone: zone.id } : {};
  const ghost = (intent: string, g: Partial<Ghost>): Ghost => ({ source, intent, lit: [], focus: null, card: null, suggestions: [], ...g });
  const lightAll = (state: string) => matchSessions(ctx.sessions, ctx.layout, { state, ...inZone }).map((s) => targetKey('session', s.id));
  const where = zone ? ` in ${zone.name}` : '';

  const open = RULES.open.exec(t);
  if (open) {
    const suggestions = suggestionsFor(open[4]!, ctx);
    if (suggestions.length) return ghost('open', { suggestions, lit: [suggestions[0]!.key] });
  }
  if (RULES.interrupted.test(t)) {
    return ghost('interrupted', { lit: lightAll('interrupted'), card: card(`Cut off${where}`, [{ type: 'status', sessions: { state: 'interrupted', ...inZone } }]), focus: zone ? { kind: 'zone', id: zone.id } : null });
  }
  if (RULES.needs.test(t)) {
    return ghost('needs_you', { lit: lightAll('needs_you'), card: card(`Needs you${where}`, [{ type: 'status', sessions: { state: 'needs_you', ...inZone } }]), focus: zone ? { kind: 'zone', id: zone.id } : null });
  }
  if (RULES.usage.test(t)) {
    return ghost('usage', { card: card('Usage', [{ type: 'usage', period: periodOf(t) }]) });
  }
  if (RULES.working.test(t)) {
    return ghost('working', { lit: lightAll('working'), focus: zone ? { kind: 'zone', id: zone.id } : null });
  }
  if (zone) return ghost('zone', { focus: { kind: 'zone', id: zone.id }, lit: [targetKey('zone', zone.id)] });
  return null;
}
