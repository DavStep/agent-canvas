import type { SessionView } from '../../../shared/types.ts';
import { needsOwner, isAnswered } from '../briefing.ts';
import type { Conversations } from './conversations.ts';

export interface SectionChat { id: string; session?: SessionView; priority?: boolean }
export interface ConversationSection { name: 'Priority' | 'Recent conversations'; ids: string[] }

export function priorityChat({priority, session}: SectionChat): boolean {
  return !!priority || !!session && needsOwner(session) && !isAnswered(session);
}

/** Each local dependency family stays together. Its first ready sources precede their consumers.
 * A priority or pin promotes the family once. Unlinked chats simply follow message order. */
export function conversationSections(chats: SectionChat[], edges: readonly { from: string; to: string }[], prefs: Conversations, orchestrator?: string | null): ConversationSection[] {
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
  const pins = new Set(prefs.pins);
  const facts = chats.map(chat => {
    const { id, session } = chat;
    const ownerId = session?.id ?? id;
    const message = prefs.messages[ownerId] ?? session?.lastPromptAt ?? 0;
    const rank = priorityChat(chat) ? 0 : pins.has(ownerId) ? 1 : 2;
    return { id, rank, message, activity: session?.stateSince ?? 0 };
  });
  facts.sort((a, b) => a.rank - b.rank || b.message - a.message || b.activity - a.activity || a.id.localeCompare(b.id));
  const rank = new Map(facts.map((f, i) => [f.id, i]));
  const visited = new Set<string>();
  const priority: string[] = [], recent: string[] = [];
  for (const first of facts) {
    if (visited.has(first.id)) continue;
    const family = new Set([first.id]);
    for (const id of family) for (const neighbor of neighbors.get(id) ?? []) family.add(neighbor);
    const pending = [...family].sort((a, b) => rank.get(a)! - rank.get(b)!);
    const dest = first.rank < 2 ? priority : recent;
    while (pending.length) {
      const next = pending.findIndex(id => (parents.get(id) ?? []).every(parent => visited.has(parent)));
      // A damaged cycle still draws every chat exactly once.
      const [id] = pending.splice(Math.max(0, next), 1);
      visited.add(id!); dest.push(id!);
    }
  }
  // The project chat owns the first slot in the first visible band, just as in manual layout.
  if (orchestrator && byId.has(orchestrator)) {
    const firstBand = priority.length ? priority : recent;
    const previous = priority.includes(orchestrator) ? priority : recent;
    previous.splice(previous.indexOf(orchestrator), 1);
    firstBand.unshift(orchestrator);
  }
  const sections: ConversationSection[] = [];
  if (priority.length) sections.push({ name: 'Priority', ids: priority });
  if (recent.length) sections.push({ name: 'Recent conversations', ids: recent });
  return sections;
}
