// Owner actions on this Mac. Provider state changes and automated turns never update these times.
import { boardChatKind, isChatKind, type ChatKind } from '../../../shared/chatKind.ts';
import { planId, type RunView } from '../../../shared/runs.ts';
import type { SessionView } from '../../../shared/types.ts';
import { cardWaits, type CardWait } from '../links/links.ts';
import { useSyncExternalStore } from 'react';

export interface Conversations {
  messages: Record<string, number>;
  /** When the owner last opened each chat (epoch ms): the board's order within a state. */
  opened?: Record<string, number>;
  kinds?: Record<string, ChatKind>;
  pins: string[];
  /** Manual reminders only. Never a signal for owner requests or ordering. */
  attentionMarks?: string[];
  manualZones: string[];
}
const key = 'agent-canvas.conversation-order';
const empty: Conversations = { messages: {}, opened: {}, pins: [], manualZones: [] };
const times = (v: unknown): Record<string, number> =>
  Object.fromEntries(Object.entries(v ?? {}).filter(([, time]) => typeof time === 'number' && time > 0));
let cached: Conversations | undefined;
const listeners = new Set<() => void>();

export function canPinChat(s: SessionView, prefs: Conversations, projectIds?: ReadonlySet<string>, waits?: ReadonlyMap<string, CardWait>) {
  return projectIds?.has(s.id) || boardChatKind(s, prefs.kinds?.[s.id], waits?.get(s.id)?.chatKind) === 'task';
}

/** Ignore pins saved by older versions for command blocks. Keep the original preference
 * when a queued operation temporarily changes how a real chat is presented. */
export function chatPins(prefs: Conversations, sessions: readonly SessionView[] | null | undefined,
  projectIds: ReadonlySet<string>, waits: ReadonlyMap<string, CardWait>): string[] {
  if (!prefs.pins.length || !sessions?.length) return prefs.pins;
  const eligible = new Set(prefs.pins);
  for (const s of sessions) {
    if (eligible.has(s.id) && !canPinChat(s, prefs, projectIds, waits)) {
      eligible.delete(s.id);
    }
  }
  return eligible.size === prefs.pins.length ? prefs.pins : [...eligible];
}

function read(): Conversations {
  if (cached) return cached;
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}');
    const ids = (v: unknown): string[] => Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
    cached = {
      kinds: Object.fromEntries(Object.entries(value.kinds ?? {}).filter(([, kind]) => isChatKind(kind))),
      messages: times(value.messages),
      opened: times(value.opened),
      // Older installs recorded only opt-ins under groupedZones. All of those zones
      // now get sections by default. Keep explicit manual choices from either format.
      pins: ids(value.pins), attentionMarks: ids(value.attentionMarks), manualZones: ids(value.manualZones),
    } as Conversations;
  } catch { cached = empty; }
  return cached;
}
function save(value: Conversations, requirePersistence = false) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { if (requirePersistence) return false; }
  cached = value;
  for (const fn of listeners) fn();
  return true;
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useConversations = () => useSyncExternalStore(subscribe, read, () => empty);
const latest = (record: Record<string, number>, id: string, at: number) =>
  Object.fromEntries(Object.entries({ ...record, [id]: at }).sort((a, b) => b[1] - a[1]).slice(0, 2000));
export function recordMessage(id: string, at: number) {
  const state = read();
  if ((state.messages[id] ?? 0) >= at) return;
  save({ ...state, messages: latest(state.messages, id, at) });
}
/** The owner opened a chat. The board takes the new order when it is next in view. */
export function recordOpened(id: string, at = Date.now()) {
  const state = read();
  if ((state.opened?.[id] ?? 0) >= at) return;
  save({ ...state, opened: latest(state.opened ?? {}, id, at) });
}
export function setCardKind(id: string, kind?: ChatKind) {
  const state = read();
  const kinds = { ...state.kinds };
  if (kind) kinds[id] = kind;
  else delete kinds[id];
  save({ ...state, kinds });
}
export function toggleChoice(kind: 'pins' | 'attentionMarks' | 'manualZones', id: string) {
  const state = read();
  const ids = state[kind] ?? [];
  save({ ...state, [kind]: ids.includes(id) ? ids.filter(v => v !== id) : [...ids, id] });
}

/** The scheduler replaces a planned card's id when it starts the real chat. */
export function adoptStartedPlans(runs: readonly RunView[] | undefined) {
  for (const run of runs ?? []) {
    if (run.target.kind !== 'new' || !run.startedId) continue;
    const state = read();
    const plan = planId(run.id);
    if (!Object.hasOwn(state.messages, plan) && !Object.hasOwn(state.opened ?? {}, plan) && !state.kinds?.[plan]
      && !state.pins.includes(plan) && !state.attentionMarks?.includes(plan)) continue;
    const { [plan]: at, ...messages } = state.messages;
    if (at) messages[run.startedId] = Math.max(at, messages[run.startedId] ?? 0);
    const { [plan]: openedAt, ...opened } = state.opened ?? {};
    if (openedAt) opened[run.startedId] = Math.max(openedAt, opened[run.startedId] ?? 0);
    const migrate = (ids: string[]) => ids.includes(plan)
      ? [...new Set(ids.map(id => id === plan ? run.startedId! : id))] : ids;
    const { [plan]: kind, ...kinds } = state.kinds ?? {};
    if (kind) kinds[run.startedId] ??= kind;
    save({ ...state, messages, opened, kinds, pins: migrate(state.pins), attentionMarks: migrate(state.attentionMarks ?? []) });
  }
}

/** Main resolves the target. Compare again on delivery, including requests queued while the
 * page loaded. Write once, preserving recency, draft, read state and all other preferences. */
export function chatFlags(snapshot: import('../../../shared/types.ts').Snapshot | null, args: Record<string, unknown>) {
  const { id, pinned, attention, startedAt, cwd, expires } = args;
  const session = snapshot?.sessions.find(c => c.id === id);
  const fail = (text: string) => ({ text, isError: true });
  if (!snapshot || !session || typeof id !== 'string' || session.startedAt !== startedAt || session.cwd !== cwd ||
      Object.hasOwn(snapshot.layout.archivedChats ?? {}, id) || typeof expires !== 'number' || !(Date.now() < expires) ||
      (pinned !== undefined && typeof pinned !== 'boolean') || (attention !== undefined && typeof attention !== 'boolean')) {
    return fail('Chat changed or request expired. Refresh and try again.');
  }
  const state = read();
  const projects = new Set([...Object.values(snapshot.projectChats ?? {}), ...(snapshot.projectConversations ?? []).map(c => c.id)]);
  const canPin = canPinChat(session, state, projects, cardWaits(snapshot.runs));
  if (pinned !== undefined && !canPin) return fail('Only task and project chats can be pinned.');
  const next = { ...state };
  let changed = false;
  for (const [key, value] of [['pins', pinned], ['attentionMarks', attention]] as const) {
    const ids = state[key] ?? [];
    if (value === undefined || ids.includes(id) === value) continue;
    next[key] = value ? [...ids, id] : ids.filter(x => x !== id);
    changed = true;
  }
  if (changed && !save(next, true)) return fail('Could not save the chat settings.');
  return { text: JSON.stringify({ id, changed, canPin, pinned: canPin && next.pins.includes(id),
    attention: next.attentionMarks?.includes(id) ?? false }), isError: false };
}
