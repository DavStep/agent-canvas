import type { SessionView } from '../../../shared/types.ts';
import { needsOwner, isAnswered } from '../briefing.ts';
import type { Conversations } from './conversations.ts';

export interface SectionChat { id: string; session?: SessionView; priority?: boolean; compact?: boolean }
export interface ConversationSection { name: 'Priority' | 'Recent conversations'; families: string[][] }

export function priorityChat({priority, session}: SectionChat): boolean {
  return !!priority || !!session && needsOwner(session) && !isAnswered(session);
}

/** Where a chat's state puts it within its pin group: finished or waiting on the owner (done,
 * answered, blocked, a question, stopped), then working, then idle, then unknown. */
export function stateTier({ priority, session }: SectionChat): number {
  if (priority || session?.state === 'needs_you' || (session?.state === 'idle' && session.stopped)) return 0;
  if (session?.state === 'working') return 1;
  return !session || session.state === 'idle' ? 2 : 3;
}

/** The order a zone last showed: each chat's id, in order, with its place key (pin and state tier). */
export type ShownOrder = ReadonlyMap<string, string>;

/** The board's order, top row to bottom row: pinned chats first, then by state (stateTier),
 * then the chat the owner last opened or wrote to. A pin outranks state, so a pinned idle chat
 * comes before an unpinned finished one. Each local dependency family stays together where its
 * first member falls, and its ready sources precede their consumers.
 *
 * With `memory.shown` (the order the zone showed last), a chat moves only when its pin or state
 * tier changes, or it is new: it is then put where the full order would put it among the others,
 * which keep their places. Opening a chat, a new prompt or a status file touch alone moves
 * nothing. Without it (first draw, Tidy) the whole zone is sorted afresh. `memory.shown` is
 * replaced with the order returned. */
export function conversationSections(chats: SectionChat[], edges: readonly { from: string; to: string }[], prefs: Conversations,
  orchestrator?: string | null, memory?: { shown?: ShownOrder }): ConversationSection[] {
  const pins = new Set(prefs.pins);
  const facts = chats.map(chat => {
    const { id, session } = chat;
    const ownerId = session?.id ?? id;
    const opened = Math.max(prefs.opened?.[ownerId] ?? 0, prefs.messages[ownerId] ?? 0, session?.lastPromptAt ?? 0);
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
    ordered = [...shown].flatMap(([id, place]) => { const f = byId.get(id); return f && f.place === place ? [f] : []; });
    const kept = new Set(ordered.map(f => f.id));
    for (const f of facts.filter(f => !kept.has(f.id)).sort(before)) {
      const at = ordered.findIndex(o => before(f, o) < 0);
      ordered.splice(at < 0 ? ordered.length : at, 0, f);
    }
  } else ordered = facts.sort(before);
  if (memory) memory.shown = new Map(ordered.map(f => [f.id, f.place]));
  // Idle chats nobody pinned are the "Recent conversations" below the rest.
  return familySections(ordered.map(f => ({ id: f.id, priority: f.pinned || f.tier < 2, compact: f.compact })), edges, orchestrator);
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
