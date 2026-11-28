// The stage: what the agent puts up beside the canvas while it talks, and what it is pointing at.
// It holds what is being talked about now, nothing more: at most three loose cards, a fourth takes
// off the one talked about longest ago, and pinned cards stay until cleared. A card names what it
// shows (a session, a zone, the usage, the open threads) and reads its own facts from the app, so
// the voice never writes a number onto it.
//
// Adapted from voicestage by snek-git, used with permission (web/js/stage.js and LESSONS.md, "A
// stage, not a dashboard"). See NOTICE.
import type { UsagePeriod } from '../../../shared/usage.ts';
import type { Target } from './director.ts';

/** widget: one of the agent's generative widgets (docs/agui.md), by its id. */
export type StageCardKind = 'session' | 'zone' | 'usage' | 'threads' | 'widget';
export interface StageCard {
  id: string;
  kind: StageCardKind;
  /** The session or zone it shows. */
  ref: string | null;
  period: UsagePeriod;
  pinned: boolean;
  /** When it was last put up, pointed at or talked about. */
  touched: number;
}

export interface StageState {
  cards: StageCard[];
  /** What is lit on the canvas. */
  lit: Target | null;
  /** The card talked about last: "pin that" pins it. */
  current: string | null;
}

export const MAX_LOOSE = 3;
export const EMPTY_STAGE: StageState = { cards: [], lit: null, current: null };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);

export function cardId(kind: StageCardKind, ref: string | null): string {
  if (kind === 'widget' && ref) return ref;
  return ref ? `${kind}-${slug(ref.replace(/^(folder|custom):/, ''))}` : kind;
}

export interface ShowResult { state: StageState; card: StageCard; dropped: string[] }

/** Puts a card up (or brings one already up forward). Past MAX_LOOSE unpinned cards, the one
    touched longest ago leaves. */
export function showCard(s: StageState, kind: StageCardKind, ref: string | null, period: UsagePeriod, now: number): ShowResult {
  const id = cardId(kind, ref);
  const existing = s.cards.find((c) => c.id === id);
  const card: StageCard = existing ? { ...existing, period, touched: now } : { id, kind, ref, period, pinned: false, touched: now };
  let cards = existing ? s.cards.map((c) => (c.id === id ? card : c)) : [...s.cards, card];
  const dropped: string[] = [];
  const loose = () => cards.filter((c) => !c.pinned);
  while (loose().length > MAX_LOOSE) {
    const oldest = loose().filter((c) => c.id !== id).sort((a, b) => a.touched - b.touched)[0];
    if (!oldest) break;
    dropped.push(oldest.id);
    cards = cards.filter((c) => c.id !== oldest.id);
  }
  return { state: { ...s, cards, current: id }, card, dropped };
}

/** Pins a card, or the one talked about last; null when there is none. */
export function pinCard(s: StageState, id: string | null, now: number): { state: StageState; card: StageCard | null } {
  const target = id ?? s.current ?? s.cards.filter((c) => !c.pinned).sort((a, b) => b.touched - a.touched)[0]?.id ?? null;
  const card = target ? s.cards.find((c) => c.id === target) : undefined;
  if (!card) return { state: s, card: null };
  const pinned = { ...card, pinned: true, touched: now };
  return { state: { ...s, cards: s.cards.map((c) => (c.id === card.id ? pinned : c)), current: card.id }, card: pinned };
}

export function unpinCard(s: StageState, id: string): StageState {
  return { ...s, cards: s.cards.map((c) => (c.id === id ? { ...c, pinned: false } : c)) };
}

/** Takes cards off: the ones named, or every unpinned one (pinned too with `all`). The light on
    the canvas goes out with a full clear. */
export function clearStage(s: StageState, ids: string[] | null, all = false): { state: StageState; removed: string[] } {
  const gone = s.cards.filter((c) => (ids ? ids.includes(c.id) : all || !c.pinned)).map((c) => c.id);
  const cards = s.cards.filter((c) => !gone.includes(c.id));
  return {
    state: { cards, lit: ids ? s.lit : null, current: s.current && gone.includes(s.current) ? null : s.current },
    removed: gone,
  };
}

/** Lights something on the canvas; a stage card it is about becomes the current one. */
export function lightUp(s: StageState, t: Target | null, now: number): StageState {
  const card = t && s.cards.find((c) => (t.kind === 'card' ? c.id === t.id : c.ref === t.id));
  return {
    ...s,
    lit: t,
    current: card ? card.id : s.current,
    cards: card ? s.cards.map((c) => (c.id === card.id ? { ...c, touched: now } : c)) : s.cards,
  };
}

/** The stage as the voice reads it (read_stage). */
export function describeStage(s: StageState, titleOf: (c: StageCard) => string): string {
  const lit = s.lit ? `Lit on the canvas: ${s.lit.kind} "${s.lit.name}".` : 'Nothing is lit on the canvas.';
  if (s.cards.length === 0) return `The stage is empty. ${lit}`;
  const list = s.cards.map((c) => `${c.id} (${c.kind}${c.pinned ? ', pinned' : ''}): ${titleOf(c)}`).join('; ');
  return `On the stage: ${list}. ${lit}`;
}

/** A tiny store the call and the React views share. */
export function createStageStore() {
  let state = EMPTY_STAGE;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(next: StageState): void {
      if (next === state) return;
      state = next;
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
export type StageStore = ReturnType<typeof createStageStore>;
