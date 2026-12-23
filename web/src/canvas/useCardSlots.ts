// The page's side of card slots (cardSlots.ts): every drawn zone's slots worked out from the
// saved ones and the cards here now, saved back with a setSlots op whenever they change (a new
// card placed, a layout from before slots frozen), and the owner's Tidy and drag. Whether the
// owner is away (the window unfocused or hidden for a while) decides what may move by itself.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Layout, LayoutOp, SessionView, ZoneLayout } from '../../../shared/types.ts';
import { sameSlots, type CardFrame, type ZoneSlots } from '../../../shared/cardSlots.ts';
import { zoneColumns } from '../../../shared/zoneSize.ts';
import { estimateCard } from '../components/Zone.tsx';
import { arrangeZone, DEFAULT_FOLD_HOURS, isAged, moveCard, shownSlots, tidyZone, wrapSlots } from './cardSlots.ts';
import { dependencyKey, groupLinkedSlots } from './linkedSlots.ts';
import type { Line } from '../links/links.ts';
import { useSlotSettings } from './slotSettings.ts';

/** Unfocused or hidden this long counts as away. */
export const AWAY_MS = 2 * 60_000;
const HOUR = 3_600_000;

/** Whether the owner is looking: the window shown and focused. */
const looking = (): boolean => document.visibilityState === 'visible' && document.hasFocus();

/** True once the window has been unfocused or hidden for `ms`; false again as soon as it is back. */
export function useAway(ms = AWAY_MS): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(timer);
      if (looking()) setAway(false);
      else timer = setTimeout(() => setAway(!looking()), ms);
    };
    check();
    window.addEventListener('focus', check);
    window.addEventListener('blur', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('blur', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [ms]);
  return away;
}

export interface CardTidy { zoneId: string; before: ZoneSlots; after: ZoneSlots }

export interface CardSlotsArgs {
  links: readonly Line[];
  groups: { zone: ZoneLayout; cards: SessionView[] }[];
  layout: Layout | null;
  send(op: LayoutOp): Promise<void>;
  now: number;
  /** Cards the board needs to show, including open threads’ source chats. */
  keep: ReadonlySet<string>;
  messages: Readonly<Record<string, number>>;
  /** Pinned chats and when the owner last opened each: Tidy's priority (web/src/order.ts). */
  pins?: readonly string[];
  opened?: Readonly<Record<string, number>>;
}

export interface CardSlots {
  /** What a zone draws: its columns of cards and its folded cards (undefined: no slots yet). */
  shown(zoneId: string): ZoneSlots | undefined;
  /** Tidy a zone by recent activity; the tidy, for an undo, or null when nothing moved. */
  tidy(zoneId: string): CardTidy | null;
  /** Put the tidied zone back as it was. */
  undo(t: CardTidy): void;
  /** A card dragged within its zone (or into another) to column `col`, before card `before`. */
  move(zoneId: string, id: string, col: number, before: string | null, frame?: CardFrame): void;
  frame(zoneId: string, id: string, frame: CardFrame | null): void;
}

export function useCardSlots({ links, groups, layout, send, now, keep, messages, pins, opened }: CardSlotsArgs): CardSlots {
  const settings = useSlotSettings();
  const away = useAway();
  // Zones arranged since the app started: their first arrangement may fold idle cards.
  const started = useRef(new Set<string>());
  // What was last sent per zone, so a refused op is not sent again on every render.
  const sent = useRef(new Map<string, string>());
  const foldAfterMs = settings.foldAfterHours === null ? null : settings.foldAfterHours * HOUR;
  const groupAfterMs = foldAfterMs ?? DEFAULT_FOLD_HOURS * HOUR;
  const saved = layout?.slots;
  // A locally sent message can be newer than the last provider snapshot.
  const unfolded = useMemo(() => {
    const ids = new Set(keep);
    for (const [id, at] of Object.entries(messages)) {
      if (now - at < groupAfterMs) ids.add(id);
    }
    return ids;
  }, [keep, messages, now, groupAfterMs]);
  // Remember the local topology, independently of run state. A new link arranges its family
  // once. A drag or undo then survives snapshots and reloads of the saved layout.
  const previousLinks = useRef(new Map<string, Set<string>>());
  const localLinks = useMemo(() => {
    const homes = new Map(groups.flatMap(g => g.cards.map(c => [c.id, g.zone.id] as const)));
    const out = new Map<string, Line[]>();
    for (const line of links) {
      const zone = homes.get(line.from);
      if (!zone || homes.get(line.to) !== zone) continue;
      if (!out.has(zone)) out.set(zone, []);
      out.get(zone)!.push(line);
    }
    return out;
  }, [groups, links]);
  const arranged = useMemo(() => {
    const out = new Map<string, ZoneSlots>();
    for (const { zone, cards } of groups) {
      const mine = saved?.[zone.id];
      if (mine === undefined && cards.length === 0) continue;
      const base = arrangeZone(mine, cards, {
        now, foldAfterMs, away, startup: !started.current.has(zone.id),
        autoTidy: settings.autoTidy, keep: unfolded, heightOf: estimateCard, pins, seen: { opened, messages },
      });
      const edges = localLinks.get(zone.id) ?? [];
      const known = previousLinks.current.get(zone.id);
      const regroup = !mine || (away && settings.autoTidy);
      const groupNewLinks = regroup || known !== undefined;
      out.set(zone.id, groupNewLinks ? groupLinkedSlots(base, edges, regroup ? undefined : known) : base);
    }
    return out;
  }, [groups, saved, now, foldAfterMs, away, settings.autoTidy, unfolded, localLinks, pins, opened, messages]);

  useEffect(() => {
    for (const [zoneId, slots] of arranged) {
      started.current.add(zoneId);
      previousLinks.current.set(zoneId, new Set(localLinks.get(zoneId)?.map(dependencyKey)));
      if (sameSlots(saved?.[zoneId], slots)) { sent.current.delete(zoneId); continue; }
      const text = JSON.stringify(slots);
      if (sent.current.get(zoneId) === text) continue;
      sent.current.set(zoneId, text);
      send({ type: 'setSlots', zoneId, slots }).catch(() => {});
    }
  }, [arranged]);

  const cardsOf = useMemo(() => new Map(groups.map((g) => [g.zone.id, g.cards])), [groups]);
  const latest = useRef({ arranged, cardsOf, now, foldAfterMs, keep: unfolded, localLinks, layout, pins, seen: { opened, messages } });
  latest.current = { arranged, cardsOf, now, foldAfterMs, keep: unfolded, localLinks, layout, pins, seen: { opened, messages } };

  const shown = useCallback((zoneId: string) => {
    const slots = arranged.get(zoneId);
    if (!slots) return undefined;
    const cards = cardsOf.get(zoneId) ?? [];
    const older = new Set(cards.filter(s => !unfolded.has(s.id) && isAged(s, now, groupAfterMs)).map(s => s.id));
    return shownSlots(slots, new Set(cards.map(s => s.id)), older);
  }, [arranged, cardsOf, unfolded, now, groupAfterMs]);

  const tidy = useCallback((zoneId: string): CardTidy | null => {
    const { arranged: all, cardsOf: cards, now: at, foldAfterMs: fold, keep: open, pins: pinned, seen } = latest.current;
    const before = all.get(zoneId);
    if (!before) return null;
    const sorted = tidyZone(before, cards.get(zoneId) ?? [], { now: at, foldAfterMs: fold, keep: open, pins: pinned, seen });
    const after = groupLinkedSlots(sorted, latest.current.localLinks.get(zoneId) ?? []);
    if (sameSlots(before, after)) return null;
    send({ type: 'setSlots', zoneId, slots: after }).catch(() => {});
    return { zoneId, before, after };
  }, [send]);

  const undo = useCallback((t: CardTidy) => {
    send({ type: 'setSlots', zoneId: t.zoneId, slots: t.before }).catch(() => {});
  }, [send]);

  const move = useCallback((zoneId: string, id: string, col: number, before: string | null, frame?: CardFrame) => {
    const slots = latest.current.arranged.get(zoneId) ?? { columns: [], earlier: [] };
    const width = latest.current.layout?.zones.find(zone => zone.id === zoneId)?.size?.width;
    const limit = width === undefined ? undefined : zoneColumns(width);
    let base = slots;
    if (limit !== undefined) {
      const present = new Set(latest.current.cardsOf.get(zoneId)?.map(card => card.id));
      const visible = shownSlots(slots, present);
      const wrapped = wrapSlots(visible, limit);
      if (wrapped !== visible) {
        // A drop adopts the visible grid. Keep absent sessions as reusable holes at the end.
        base = { ...slots, columns: wrapped.columns };
        const last = base.columns.at(-1);
        if (last) last.push(...slots.columns.flat().filter(card => !present.has(card)));
      }
    }
    const next = withFrame(moveCard(base, id, col, before, limit), id, frame);
    if (!sameSlots(slots, next)) send({ type: 'setSlots', zoneId, slots: next }).catch(() => {});
  }, [send]);

  const frame = useCallback((zoneId: string, id: string, value: CardFrame | null) => {
    const slots = latest.current.arranged.get(zoneId) ?? { columns: [], earlier: [] };
    const next = withFrame(slots, id, value);
    if (!sameSlots(slots, next)) send({ type: 'setSlots', zoneId, slots: next }).catch(() => {});
  }, [send]);

  return { shown, tidy, undo, move, frame };
}

function withFrame({ frames: saved, ...slots }: ZoneSlots, id: string, frame?: CardFrame | null): ZoneSlots {
  const frames = { ...saved };
  if (frame) frames[id] = frame;
  else delete frames[id];
  return Object.keys(frames).length ? { ...slots, frames } : slots;
}
