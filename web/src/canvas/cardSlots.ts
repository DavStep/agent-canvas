// Where each card sits in its zone, kept as the zone's slots (shared/cardSlots.ts) so cards stay
// put: a state change, new activity or a card growing taller never moves a card to another slot.
// What does move them, and how little:
// - A new card takes the first free slot (a hole a card that left behind, in reading order),
//   else the end of the shortest column, or a new column when the zone is due one. Nothing else
//   moves, except the cards under a filled hole, by one card.
// - A card that leaves leaves a hole: the cards under it in its column close up, the rest stay.
// - Only while the owner is away (the window unfocused or hidden for a while) are holes and empty
//   columns cleared, idle cards untouched for long folded into "Earlier", and, when the owner
//   asked for it, the zone tidied. On app start idle cards are folded too, nothing else.
// - Tidy (on demand, with undo) re-orders a zone in the board's priority (order.ts), read left to
//   right, row by row; a drag puts a card in a slot.
// Layouts saved before slots existed keep the order they showed: it is frozen as the slots.
import type { SessionView } from '../../../shared/types.ts';
import { COLUMN_W, cleanZoneSlots, sameSlots, type ZoneSlots } from '../../../shared/cardSlots.ts';
import { sortCards, type Interactions } from '../order.ts';
import { stackCards } from './stackCards.ts';

export type { ZoneSlots };

/** As many columns as a zone's cards take (stackCards). */
export const MAX_COLUMNS = 5;
/** Folding after eight hours idle, unless the owner chose otherwise. */
export const DEFAULT_FOLD_HOURS = 8;

/** The columns a zone of n cards is given: about √n, at most five. */
export const columnsWanted = (n: number): number => (n === 0 ? 0 : Math.min(MAX_COLUMNS, Math.ceil(Math.sqrt(n))));

/** An idle session untouched for longer than `foldAfterMs` (null: never folds). */
export const isAged = (s: Pick<SessionView, 'state' | 'stateSince' | 'lastPromptAt'>, now: number, foldAfterMs: number | null): boolean =>
  foldAfterMs !== null && s.state === 'idle' && now - Math.max(s.stateSince, s.lastPromptAt ?? 0) >= foldAfterMs;

/** Newest first: the latest start, then id, so equal starts keep one order. */
const newestFirst = (a: SessionView, b: SessionView): number =>
  b.startedAt - a.startedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** The latest activity first: the latest state change, then the latest start, then id. */
const recentFirst = (a: SessionView, b: SessionView): number => b.stateSince - a.stateSince || newestFirst(a, b);

/** A layout from before slots: the order it showed (state, then recency, in shortest-column
    stacks), frozen. `heightOf` is the card height the zone first draws with. */
export function migrateSlots(cards: SessionView[], heightOf: (s: SessionView) => number): ZoneSlots {
  return cleanZoneSlots({ columns: stackCards(sortCards(cards).map((s) => ({ id: s.id, cardH: heightOf(s) }))), earlier: [] });
}

/** Puts `id` in the first free slot of `columns` (changed in place); `present` is who is here now. */
export function placeCard(columns: string[][], id: string, present: ReadonlySet<string>): void {
  const rows = columns.reduce((n, c) => Math.max(n, c.length), 0);
  for (let r = 0; r < rows; r++) {
    for (const col of columns) {
      if (r < col.length && !present.has(col[r]!)) { col[r] = id; return; }
    }
  }
  const total = columns.reduce((n, c) => n + c.length, 0);
  if (columns.length < columnsWanted(total + 1)) { columns.push([id]); return; }
  let target = 0;
  for (let j = 1; j < columns.length; j++) if (columns[j]!.length < columns[target]!.length) target = j;
  columns[target]!.push(id);
}

export interface ArrangeContext {
  now: number;
  /** Fold idle cards untouched this long (ms); null never folds. */
  foldAfterMs: number | null;
  /** The owner has been away: holes and empty columns may be cleared, idle cards folded. */
  away: boolean;
  /** The zone's first arrangement since the app started: idle cards may be folded. */
  startup: boolean;
  /** While away, tidy the zone by recent activity too (the owner's setting). */
  autoTidy?: boolean;
  /** Cards never folded now (the open chat's). */
  keep?: ReadonlySet<string>;
  /** Pinned chats, which Tidy puts first. */
  pins?: readonly string[];
  /** When the owner last opened or wrote to each chat, Tidy's order within a state. */
  seen?: Interactions;
  /** The height a card is first drawn at, for a layout from before slots. */
  heightOf(s: SessionView): number;
}

/**
 * The zone's slots for these cards: the saved ones with new cards placed and, when the context
 * allows it, holes cleared and idle cards folded. Returns `saved` itself when nothing changed.
 */
export function arrangeZone(saved: ZoneSlots | undefined, cards: SessionView[], ctx: ArrangeContext): ZoneSlots {
  const base = saved ?? migrateSlots(cards, ctx.heightOf);
  const byId = new Map(cards.map((s) => [s.id, s]));
  const present = new Set(byId.keys());
  const aged = (id: string): boolean => {
    const s = byId.get(id);
    return s !== undefined && !base.frames?.[id]?.outside && !ctx.keep?.has(id) && isAged(s, ctx.now, ctx.foldAfterMs);
  };
  const folding = ctx.away || ctx.startup;
  if (ctx.away && ctx.autoTidy) return keepSame(saved, tidyZone(base, cards, ctx));

  let columns = base.columns.map((c) => [...c]);
  // A folded card that wakes (works, needs the owner, or is touched) leaves the fold, as a new card.
  let earlier = base.earlier.filter((id) => !present.has(id) || aged(id));
  if (folding) {
    const folded = new Set<string>();
    const rows = columns.reduce((n, c) => Math.max(n, c.length), 0);
    for (let r = 0; r < rows; r++) for (const col of columns) if (r < col.length && aged(col[r]!)) folded.add(col[r]!);
    if (folded.size > 0) {
      columns = columns.map((c) => c.filter((id) => !folded.has(id)));
      earlier = [...earlier, ...folded];
    }
  }
  if (ctx.away) {
    columns = columns.map((c) => c.filter((id) => present.has(id))).filter((c) => c.length > 0);
    earlier = earlier.filter((id) => present.has(id));
  }
  const placed = new Set([...columns.flat(), ...earlier]);
  for (const s of cards.filter((c) => !placed.has(c.id)).sort(newestFirst)) {
    if (folding && aged(s.id)) earlier.push(s.id);
    else placeCard(columns, s.id, present);
  }
  return keepSame(saved, cleanZoneSlots({ ...base, columns, earlier }));
}

const keepSame = (saved: ZoneSlots | undefined, next: ZoneSlots): ZoneSlots =>
  saved !== undefined && sameSlots(saved, next) ? saved : next;

/** Tidy: the zone's cards in the board's priority (pinned, blocked, questions, answered, done,
    working, idle, then the one last interacted with), read left to right, row by row; idle cards
    untouched for long folded (when folding is on). Holes go. */
export function tidyZone(slots: ZoneSlots, cards: SessionView[], ctx: Pick<ArrangeContext, 'now' | 'foldAfterMs' | 'keep' | 'pins' | 'seen'>): ZoneSlots {
  const aged = (s: SessionView): boolean => !slots.frames?.[s.id]?.outside && !ctx.keep?.has(s.id) && isAged(s, ctx.now, ctx.foldAfterMs);
  const present = new Set(cards.map((s) => s.id));
  const outside = cards.filter(s => slots.frames?.[s.id]?.outside);
  const shown = sortCards(cards.filter(s => !slots.frames?.[s.id]?.outside && !aged(s)), ctx.pins, ctx.seen);
  const cols = columnsWanted(shown.length);
  const columns: string[][] = Array.from({ length: cols }, () => []);
  shown.forEach((s, i) => columns[i % cols]!.push(s.id));
  // Keep a slot for the overview, after the sorted rows so it costs no grid space.
  if (outside.length && !columns.length) columns.push([]);
  outside.forEach((s, i) => columns[i % columns.length]!.push(s.id));
  const folded = new Set(cards.filter(aged).map((s) => s.id));
  const earlier = [...slots.earlier.filter((id) => folded.has(id)), ...cards.filter((s) => folded.has(s.id) && !slots.earlier.includes(s.id)).sort(recentFirst).map((s) => s.id)];
  // A later drag/resize writes a normal anchored frame again. Tidy retains custom sizes.
  const frames = Object.fromEntries(Object.entries(slots.frames ?? {})
    .filter(([, frame]) => frame.outside || frame.width !== COLUMN_W || frame.height)
    .map(([id, frame]) => [id, frame.outside ? frame : { ...frame, sizeOnly: true as const }]));
  return cleanZoneSlots({ columns, earlier: earlier.filter((id) => present.has(id)), packed: true, frames });
}

/** A card dragged to column `col`, before the card `before` (null: the column's end). A column
    past the last opens a new one, up to five. */
export function moveCard(slots: ZoneSlots, id: string, col: number, before: string | null, limit = MAX_COLUMNS): ZoneSlots {
  const columns = slots.columns.map((c) => c.filter((x) => x !== id));
  const earlier = slots.earlier.filter((x) => x !== id);
  const to = Math.max(0, Math.min(col, columns.length, limit - 1));
  if (to === columns.length) columns.push([]);
  const target = columns[to]!;
  const at = before === null ? -1 : target.indexOf(before);
  target.splice(at < 0 ? target.length : at, 0, id);
  return cleanZoneSlots({ ...slots, columns, earlier });
}

/** What a zone draws from its slots: each column's cards here now (holes skipped; an emptied
    column keeps its place unless it is the last), and the folded cards here now. */
export function shownSlots(slots: ZoneSlots, present: ReadonlySet<string>, older?: ReadonlySet<string>): ZoneSlots {
  // Chats can age while the board stays open. Project them into the same group without
  // rewriting manual positions or waiting for a restart or an away tidy.
  const earlier = slots.earlier.filter(id => present.has(id));
  const columns = slots.columns.map(column => column.filter(id => {
    if (!present.has(id)) return false;
    if (slots.frames?.[id]?.outside || !older?.has(id)) return true;
    earlier.push(id);
    return false;
  }));
  while (columns.length > 0 && columns[columns.length - 1]!.length === 0) columns.pop();
  return { ...slots, columns, earlier };
}

/** Wrap the visible slots in reading order when the new width changes the column count.
    Keep the original slots for auto size. A manual drop can adopt the wrapped columns. */
export function wrapSlots(slots: ZoneSlots, limit: number): ZoneSlots {
  const columns = slots.columns;
  const count = Math.min(limit, columns.reduce((total, column) => total + column.length, 0));
  if (count === columns.length) return slots;
  const wrapped = Array.from({ length: count }, (): string[] => []);
  const rows = Math.max(0, ...columns.map(column => column.length));
  let index = 0;
  for (let row = 0; row < rows; row++) {
    for (const column of columns) {
      const id = column[row];
      if (id !== undefined) wrapped[index++ % count]!.push(id);
    }
  }
  return { ...slots, columns: wrapped };
}
