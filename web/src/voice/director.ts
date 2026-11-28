// The director: while the agent talks, it picks which thing on the canvas the words are about, so
// the canvas can glide there and light it up. Names are matched first, at once, in what has just
// been said; a small fast model (server/voice/director.ts) is the upgrade, asked clause by clause
// a little ahead of the voice, and its pick wins for a moment over the name matcher.
//
// Adapted from voicestage by snek-git, used with permission (web/js/call.js findSpokenItem,
// lastWordMatchEnd, titleNames and createDirector). See NOTICE.
import type { DirectorItem } from '../../../shared/voice.ts';

/** Something on the canvas or the stage the voice may speak of. */
export interface Target {
  /** `${kind}:${id}`, unique across kinds. */
  key: string;
  kind: 'session' | 'zone' | 'note' | 'image' | 'preview' | 'card';
  id: string;
  name: string;
  /** Other ways to say it ("the login fix" for "Fix the login redirect"). */
  aliases?: string[];
}

export const targetKey = (kind: Target['kind'], id: string): string => `${kind}:${id}`;

/** After the model moves the highlight, name matching leaves it alone this long. */
export const DIRECTOR_HOLD_MS = 2500;
/** Only the end of what was said is searched: a name from a minute ago is not the topic now. */
const TAIL = 90;

const SMALL = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'my', 'your', 'is', 'it', 'this', 'that', 'session', 'zone', 'note']);

/** "Spending by category, this month" is said as "spending"; "Fix the login redirect on Hostly"
    as "fix the login redirect" or its first two words. */
export function titleNames(title: string): string[] {
  const head = String(title).split(/[,(:—–]| - | by | in the | over the | on /i)[0]!.trim();
  const words = head.split(/\s+/).filter(Boolean);
  const names = [head];
  if (words.length > 2) names.push(words.slice(0, 2).join(' '));
  // A long name is also said by its two most telling words ("purchases unavailable").
  const telling = words.filter((w) => !SMALL.has(w.toLowerCase()) && w.length > 3);
  if (telling.length >= 2 && words.length > 3) names.push(telling.slice(0, 2).join(' '));
  // "garden-sim" is said "garden sim".
  const spaced = names.map((n) => n.replace(/[-_./]+/g, ' ').replace(/\s+/g, ' ').trim());
  return [...new Set([...names, ...spaced].filter((n) => n.length >= 3))];
}

/** Where the last occurrence of needle, starting a word, ends in text, or -1. A short name must
    be a whole word. */
export function lastWordMatchEnd(text: string, needle: string): number {
  if (needle.length < 3) return -1;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const after = needle.length <= 4 ? '(?![\\p{L}\\p{N}])' : '';
  let end = -1;
  for (const m of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}${after}`, 'gu'))) end = m.index + needle.length;
  return end;
}

/** The target whose name ends latest in what was just said. On a tie the longer name wins, and a
    session or a stage card beats the zone it is in. */
export function findSpoken(said: string, targets: readonly Target[]): Target | null {
  const tail = said.slice(-TAIL).toLowerCase();
  const rank: Record<Target['kind'], number> = { card: 3, session: 2, note: 2, image: 1, preview: 1, zone: 0 };
  let best: { t: Target; end: number; len: number; rank: number } | null = null;
  for (const t of targets) {
    for (const name of [...titleNames(t.name), ...(t.aliases ?? [])]) {
      const end = lastWordMatchEnd(tail, name.toLowerCase().trim());
      if (end < 0) continue;
      const r = rank[t.kind];
      if (!best || end > best.end || (end === best.end && (name.length > best.len || (name.length === best.len && r > best.rank)))) {
        best = { t, end, len: name.length, rank: r };
      }
    }
  }
  return best?.t ?? null;
}

interface Clause { start: number; end: number; text: string; answer: string | null | undefined; seq: number }

export interface DirectorDeps {
  targets(): readonly Target[];
  /** The model; resolves one key (or null) per clause. Absent: names only. */
  ask?: (req: { items: DirectorItem[]; script: string; clauses: string[] }) => Promise<(string | null)[]>;
  /** Light this up. `source` says who chose it, for the call's record. */
  focus(target: Target, source: 'director' | 'matcher'): void;
  now?: () => number;
}

/**
 * Follows one reply at a time. `onScript` gets the reply's text as it arrives (ahead of the
 * audio), and each finished clause is sent to the model; `onHeard` gets how much has been heard,
 * and the newest clause that has started playing and has an answer wins. Older answers never move
 * the highlight back; answers that come back out of order are dropped by their number.
 */
export function createDirector(deps: DirectorDeps) {
  const now = deps.now ?? (() => performance.now());
  let clauses: Clause[] = [];
  let script = '';
  let pendingStart = 0;
  let heardUpTo = 0;
  let appliedIndex = -1;
  let seq = 0;
  let directedAt = -Infinity;
  let lastMatched: string | null = null;

  const reset = () => {
    clauses = [];
    pendingStart = 0;
    heardUpTo = 0;
    appliedIndex = -1;
    lastMatched = null;
  };

  const applyHeard = () => {
    for (let i = clauses.length - 1; i > appliedIndex; i--) {
      const c = clauses[i]!;
      if (c.start > heardUpTo || c.answer === undefined) continue;
      appliedIndex = i;
      const t = c.answer === null ? null : deps.targets().find((x) => x.key === c.answer);
      if (t) {
        directedAt = now();
        deps.focus(t, 'director');
      }
      return;
    }
  };

  const ask = (batch: Clause[]) => {
    if (!deps.ask || batch.length === 0) return;
    const targets = deps.targets();
    if (targets.length === 0) return;
    const mine = ++seq;
    batch.forEach((c) => { c.seq = mine; });
    deps.ask({ items: targets.map((t) => ({ key: t.key, name: t.name, kind: t.kind })), script: script.slice(0, batch.at(-1)!.end), clauses: batch.map((c) => c.text) })
      .then((picks) => {
        batch.forEach((c, n) => { if (clauses.includes(c) && c.seq === mine) c.answer = picks[n] ?? null; });
        applyHeard();
      })
      .catch(() => { /* the name matcher carries on */ });
  };

  return {
    /** The reply's text so far; `final` once all of it is in. */
    onScript(text: string, final: boolean): void {
      if (!text.startsWith(script.slice(0, Math.min(script.length, text.length))) || text.length < script.length) reset();
      script = text;
      const boundary = /[.,;:!?](?=\s)/g;
      boundary.lastIndex = pendingStart;
      const ends: number[] = [];
      for (let m = boundary.exec(text); m; m = boundary.exec(text)) ends.push(m.index + 1);
      if (final && text.trim().length > pendingStart) ends.push(text.length);
      const batch: Clause[] = [];
      for (const end of ends) {
        if (end <= pendingStart) continue;
        const piece = text.slice(pendingStart, end).trim();
        // Very short pieces ("Sure,") join the next clause.
        if (piece.length < 12 && end !== text.length) continue;
        const clause: Clause = { start: pendingStart, end, text: piece, answer: undefined, seq: 0 };
        clauses.push(clause);
        batch.push(clause);
        pendingStart = end;
      }
      ask(batch);
    },
    /** What has been heard of the reply so far (whole words). */
    onSaid(said: string): void {
      if (said.length < heardUpTo) reset();
      heardUpTo = said.length;
      applyHeard();
      if (now() - directedAt < DIRECTOR_HOLD_MS) return;
      const spoken = findSpoken(said, deps.targets());
      if (spoken && spoken.key !== lastMatched) {
        lastMatched = spoken.key;
        deps.focus(spoken, 'matcher');
      }
    },
    reset(): void {
      script = '';
      reset();
    },
  };
}
