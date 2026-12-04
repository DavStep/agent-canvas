import type { SessionView } from '../../../shared/types.ts';
import { needsOwner, isAnswered } from '../briefing.ts';
import type { Conversations } from './conversations.ts';

export interface SectionChat { id: string; session?: SessionView; priority?: boolean; compact?: boolean }
export interface ConversationSection { name: 'Priority' | 'Recent conversations'; families: string[][] }

export function priorityChat({priority, session}: SectionChat): boolean {
  return !!priority || !!session && needsOwner(session) && !isAnswered(session);
}

/** Each local dependency family stays together. Its first ready sources precede their consumers.
 * A decision, working chat or pin promotes the family once. Unlinked chats simply follow message order. */
export function conversationSections(chats: SectionChat[], edges: readonly { from: string; to: string }[], prefs: Conversations, orchestrator?: string | null): ConversationSection[] {
  const pins = new Set(prefs.pins);
  const facts = chats.map(chat => {
    const { id, session } = chat;
    const ownerId = session?.id ?? id;
    const message = Math.max(prefs.messages[ownerId] ?? 0, session?.lastPromptAt ?? 0);
    const rank = priorityChat(chat) ? 0 : session?.state === 'working' ? 1 : pins.has(ownerId) ? 2 : 3;
    return { id, rank, message, compact: chat.compact, activity: session?.stateSince ?? 0 };
  });
  facts.sort((a, b) => a.rank - b.rank || b.message - a.message || b.activity - a.activity || a.id.localeCompare(b.id));
  return familySections(facts.map(f => ({ id: f.id, priority: f.rank < 3, compact: f.compact })), edges, orchestrator);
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
