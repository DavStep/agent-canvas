import type { SessionView } from '../../../shared/types.ts';
import { needsOwner, isAnswered } from '../briefing.ts';
import { boardTier, lastInteracted, TIER } from '../order.ts';
import type { Conversations } from './conversations.ts';

export interface SectionChat { id: string; session?: SessionView; priority?: boolean; compact?: boolean }
export interface ConversationSection { name: 'Priority' | 'Recent conversations'; families: string[][] }

export function priorityChat({priority, session}: SectionChat): boolean {
  return !!priority || !!session && needsOwner(session) && !isAnswered(session);
}

/** Where a chat's state puts it within its pin group (web/src/order.ts): blocked, a question,
 * answered, done, working, idle, unknown. A linked board waiting on the owner counts as blocked. */
export function stateTier({ priority, session }: SectionChat): number {
  return priority ? TIER.blocked : boardTier(session);
}

/** The order a zone last showed: each chat's id, in order, with its place key (pin and state tier). */
export type ShownOrder = ReadonlyMap<string, string>;

/** The board's order, read left to right, top row to bottom row: pinned chats first, then by
 * state (stateTier: blocked, questions, answered, done, working, idle), then the chat the owner
 * last opened or wrote to. A pin outranks state, so a pinned idle chat comes before an unpinned
 * blocked one. Each local dependency family stays together where its first member falls, and its
 * ready sources precede their consumers.
 *
 * With `memory.shown` (the order the zone showed last), a chat moves only when its pin or state
 * tier changes, or it is new: it is then put where the full order would put it among the others,
 * which keep their places. Opening a chat, a new prompt or a status file touch alone moves
 * nothing. Without it (first draw, Refresh) the whole zone is sorted afresh. `memory.shown` is
 * replaced with the order returned. */
export function conversationSections(chats: SectionChat[], edges: readonly { from: string; to: string }[], prefs: Conversations,
  orchestrator?: string | null, memory?: { shown?: ShownOrder }): ConversationSection[] {
  const pins = new Set(prefs.pins);
  const facts = chats.map(chat => {
    const { id, session } = chat;
    const ownerId = session?.id ?? id;
    const opened = lastInteracted({ id: ownerId, lastPromptAt: session?.lastPromptAt }, prefs);
    const pinned = pins.has(ownerId);
    const tier = stateTier(chat);
    return { id, pinned, tier, place: `${Number(pinned)}:${tier}`, opened, compact: chat.compact, activity: session?.stateSince ?? 0 };
  });
  type Fact = typeof facts[number];
  const before = (a: Fact, b: Fact) => Number(b.pinned) - Number(a.pinned) || a.tier - b.tier || b.opened - a.opened
    || b.activity - a.activity || a.id.localeCompare(b.id);
  let ordered: Fact[];
  const shown = memory?.shown;
  if (shown) {
    const byId = new Map(facts.map(f => [f.id, f]));
    // Keep the preview's exact place through the id handoff. As with other
    // status changes, the next normal re-rank can move the confirmed chat.
    const replacements = new Map(chats.flatMap(c => c.session?.launchKey ? [[c.session.launchKey, c.id] as const] : []));
    ordered = [...shown].flatMap(([id, place]) => {
      const replacement = replacements.get(id);
      const f = byId.get(replacement ?? id);
      if (f && replacement && replacement !== id) {
        const tier = Number(place.split(':')[1]);
        return [{ ...f, place, tier }];
      }
      return f && f.place === place ? [f] : [];
    });
    const kept = new Set(ordered.map(f => f.id));
    for (const f of facts.filter(f => !kept.has(f.id)).sort(before)) {
      const at = ordered.findIndex(o => before(f, o) < 0);
      ordered.splice(at < 0 ? ordered.length : at, 0, f);
    }
  } else ordered = facts.sort(before);
  if (memory) memory.shown = new Map(ordered.map(f => [f.id, f.place]));
  // Idle chats nobody pinned are the "Recent conversations" below the rest.
  return familySections(ordered.map(f => ({ id: f.id, priority: f.pinned || f.tier < TIER.idle, compact: f.compact })), edges, orchestrator);
}

/** Input order breaks ties between independent chats, whether supplied by recency or by Tidy's slots. */
export function familySections(chats: SectionChat[], edges: readonly { from: string; to: string }[], orchestrator?: string | null): ConversationSection[] {
  const byId = new Map(chats.map(c => [c.id, c]));
  const neighbors = new Map<string, string[]>();
  const parents = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, a: string, b: string) => {
    const list = map.get(a);
    if (list) list.push(b); else map.set(a, [b]);
  };
  for (const { from, to } of edges) {
    if (from === to || !byId.has(from) || !byId.has(to)) continue;
    add(neighbors, from, to); add(neighbors, to, from); add(parents, to, from);
  }
  const rank = new Map(chats.map((f, i) => [f.id, i]));
  const visited = new Set<string>();
  const priority: string[][] = [], recent: string[][] = [];
  let projectFamily: string[] | undefined;
  for (const first of chats) {
    if (visited.has(first.id)) continue;
    const family = new Set([first.id]);
    for (const id of family) for (const neighbor of neighbors.get(id) ?? []) family.add(neighbor);
    // Where two sources are both ready, keep the operational chain together after its task cards.
    const pending = [...family].sort((a, b) => Number(!!byId.get(a)?.compact) - Number(!!byId.get(b)?.compact)
      || rank.get(a)! - rank.get(b)!);
    const ordered: string[] = [];
    const dest = first.priority ? priority : recent;
    while (pending.length) {
      const next = pending.findIndex(id => (parents.get(id) ?? []).every(parent => visited.has(parent)));
      // A damaged cycle still draws every chat exactly once.
      const [id] = pending.splice(Math.max(0, next), 1);
      visited.add(id!); ordered.push(id!);
    }
    if (orchestrator && family.has(orchestrator)) {
      projectFamily = [orchestrator, ...ordered.filter(id => id !== orchestrator)];
      if (first.priority) priority.unshift(projectFamily);
    } else dest.push(ordered);
  }
  // The orchestrator and its linked chats lead the first populated band.
  if (projectFamily && priority[0] !== projectFamily) (priority.length ? priority : recent).unshift(projectFamily);
  const sections: ConversationSection[] = [];
  if (priority.length) sections.push({ name: 'Priority', families: priority });
  if (recent.length) sections.push({ name: 'Recent conversations', families: recent });
  return sections;
}
