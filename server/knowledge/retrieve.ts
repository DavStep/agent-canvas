// Which entries go into a brief: every pinned one, then the ones that match the task best by a
// BM25 score over title, tags and body (title and tags weigh more). Local and instant: no network
// call and no embedding model. Capped in count and in size, so a growing store never crowds out
// the task itself.
import type { KnowledgeEntry } from '../../shared/knowledge.ts';

/** At most this many pinned entries (Settings refuses a further pin). */
export const MAX_PINNED = 5;
/** At most this many entries chosen by match, after the pinned ones. */
export const MAX_MATCHED = 4;
/** The characters of entry text a brief takes in all (titles, tags and bodies). */
export const MAX_CHARS = 4000;
/** One entry's body is cut to this many characters in a brief; the file has the rest. */
export const MAX_ENTRY_CHARS = 600;
/** A match scoring under this share of the best match is left out. */
export const MIN_SHARE = 0.25;

const STOP = new Set(('a an and are as at be been but by can could do does for from has have how i if in into is it its '
  + 'just me my no not of on or our out so than that the their them then there these they this to too up us was we were '
  + 'what when where which while who why will with would you your should must also any all each every only use using used '
  + 'make made get got one two new now via per about after before again more most other some such same very own here').split(' '));

/** A word's stem, enough to match "installs", "installing" and "installed" to "install". */
function stem(w: string): string {
  if (w.length <= 4 || w.endsWith('ss')) return w;
  if (w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (/(?:ches|shes|xes|zes|sses)$/.test(w)) return w.slice(0, -2);
  for (const suffix of ['ing', 'ed', 's']) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) return w.slice(0, -suffix.length);
  }
  return w;
}

export function terms(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d+$/.test(w)).map(stem);
}

const WEIGHT = { title: 3, tags: 2.5, body: 1 };
const K1 = 1.2;
const B = 0.75;

/** `strong`: a query word is in the title or tags, or two different ones are in the body. A single
    word in common with the body is not relevance. */
export interface Scored { entry: KnowledgeEntry; score: number; strong: boolean }

/** Each entry's BM25F-style score for `query`, highest first; entries scoring 0 are left out. */
export function rank(entries: readonly KnowledgeEntry[], query: string): Scored[] {
  const q = [...new Set(terms(query))];
  if (q.length === 0 || entries.length === 0) return [];
  const docs = entries.map((entry) => {
    const tf = new Map<string, number>();
    const head = new Set<string>();
    let len = 0;
    const add = (text: string, w: number, isHead: boolean) => {
      for (const t of terms(text)) { tf.set(t, (tf.get(t) ?? 0) + w); len += w; if (isHead) head.add(t); }
    };
    add(entry.title, WEIGHT.title, true);
    add(entry.tags.join(' '), WEIGHT.tags, true);
    add(entry.body, WEIGHT.body, false);
    return { entry, tf, len, head };
  });
  const avg = docs.reduce((n, d) => n + d.len, 0) / docs.length || 1;
  const n = docs.length;
  const df = new Map<string, number>();
  for (const t of q) df.set(t, docs.filter((d) => d.tf.has(t)).length);
  return docs.map(({ entry, tf, len, head }) => {
    let score = 0;
    let hits = 0;
    let inHead = false;
    for (const t of q) {
      const f = tf.get(t);
      if (!f) continue;
      hits++;
      if (head.has(t)) inHead = true;
      const d = df.get(t)!;
      const idf = Math.log(1 + (n - d + 0.5) / (d + 0.5));
      score += idf * (f * (K1 + 1)) / (f + K1 * (1 - B + B * len / avg));
    }
    return { entry, score, strong: inHead || hits >= 2 };
  }).filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
}

export interface Pick { entry: KnowledgeEntry; score: number; pinned: boolean }

/** The entries for a brief, in the order they go in: pinned (latest change first), then matches. */
export function choose(entries: readonly KnowledgeEntry[], task: string): Pick[] {
  const pinned = entries.filter((e) => e.pinned).sort((a, b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id)).slice(0, MAX_PINNED);
  const scores = new Map(rank(entries, task).map((s) => [s.entry.id, s.score]));
  const ranked = rank(entries.filter((e) => !pinned.includes(e)), task).filter((s) => s.strong);
  const best = ranked[0]?.score ?? 0;
  const matched = ranked.filter((s) => s.score >= best * MIN_SHARE).slice(0, MAX_MATCHED);
  return [
    ...pinned.map((entry) => ({ entry, score: scores.get(entry.id) ?? 0, pinned: true })),
    ...matched.map(({ entry, score }) => ({ entry, score, pinned: false })),
  ];
}
