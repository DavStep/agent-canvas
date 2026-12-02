// Comments that steer. A comment on a plan, a diff line or a region of a screenshot is the
// owner's own message to that session: it goes through the same path as the agents' messages to a
// busy chat (server/agent/chatControl.ts), with when "now": sent as a new turn to a free session,
// into the running turn where the provider takes that (Claude, Codex), and otherwise queued in
// the session's own queue (the run queue, runs.json) for when it is free. No second queue lives
// here; a thread only remembers how its message went. The session's answer is linked back to the
// thread when it names the comment's id, or when it is the first answer to the only comment waiting.
import { randomBytes } from 'node:crypto';
import type { ChatItem } from '../../shared/chat.ts';
import {
  commentIdsIn, isCommentId, isReviewDraft, isRegion, steeringMessage, MAX_COMMENT, MAX_DIFF_QUOTE_LINES, MAX_QUOTE,
  type CommentAnchor, type CommentMessage, type CommentThread, type Delivery, type DiffQuote,
} from '../../shared/artifacts.ts';
import type { RunView } from '../../shared/runs.ts';
import { ChatControl, type ChatControlDeps } from '../agent/chatControl.ts';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** A comment id the session can repeat: "c-" and six letters or digits. */
export function newCommentId(taken: ReadonlySet<string> = new Set(), random: (n: number) => Uint8Array = randomBytes): string {
  for (;;) {
    const id = `c-${[...random(6)].map((b) => ALPHABET[b % ALPHABET.length]).join('')}`;
    if (!taken.has(id)) return id;
  }
}

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null);

/** An anchor as the page sent it, with only its known fields; throws when it is not one. */
export function parseAnchor(value: unknown): CommentAnchor {
  const v = value as Record<string, unknown> | null;
  if (typeof v !== 'object' || v === null) throw new TypeError('a comment needs an anchor');
  if (v.kind === 'text') {
    const quote = str(v.quote, MAX_QUOTE)?.trim();
    if ((v.where !== 'plan' && v.where !== 'walkthrough') || !quote) throw new TypeError('a text comment quotes what it is about');
    const before = str(v.before, 200)?.trim();
    const after = str(v.after, 200)?.trim();
    return { kind: 'text', where: v.where, quote, ...(before ? { before } : {}), ...(after ? { after } : {}) };
  }
  if (v.kind === 'diff') {
    const file = str(v.file, 1000)?.trim();
    if (!file || !Array.isArray(v.lines) || v.lines.length === 0 || v.lines.length > MAX_DIFF_QUOTE_LINES) throw new TypeError('a diff comment names a file and its lines');
    const lines = v.lines.map((raw): DiffQuote => {
      const l = raw as Record<string, unknown> | null;
      const text = l ? str(l.text, 4000) : null;
      if (!l || (l.sign !== ' ' && l.sign !== '+' && l.sign !== '-') || text === null || !(l.no === null || (typeof l.no === 'number' && Number.isInteger(l.no) && l.no >= 0))) {
        throw new TypeError('a diff comment quotes lines of the diff');
      }
      return { sign: l.sign, no: l.no as number | null, text };
    });
    return { kind: 'diff', file, lines };
  }
  if (v.kind === 'media') {
    const media = str(v.media, 200);
    const name = str(v.name, 400);
    if (!media || !name) throw new TypeError('a media comment names its file');
    if (v.region !== null && v.region !== undefined && !isRegion(v.region)) throw new TypeError('a region is a box inside the image');
    const r = (v.region ?? null) as { x: number; y: number; w: number; h: number } | null;
    const time = typeof v.time === 'number' && Number.isFinite(v.time) && v.time >= 0 ? Math.round(v.time * 10) / 10 : undefined;
    return { kind: 'media', media, name, region: r ? { x: r.x, y: r.y, w: r.w, h: r.h } : null, ...(time !== undefined ? { time } : {}) };
  }
  throw new TypeError('unknown kind of comment anchor');
}

export function parseCommentText(value: unknown): string {
  const text = str(value, MAX_COMMENT)?.trim();
  if (!text) throw new TypeError(`a comment is 1 to ${MAX_COMMENT} characters`);
  return text;
}

/** Threads as read from comments.json: anything malformed is dropped, never the file. */
export function parseThreads(value: unknown): CommentThread[] {
  if (!Array.isArray(value)) return [];
  const out: CommentThread[] = [];
  for (const raw of value) {
    const t = raw as Record<string, unknown> | null;
    if (!t || !isCommentId(t.id) || typeof t.createdAt !== 'number' || !Array.isArray(t.messages)) continue;
    let anchor: CommentAnchor;
    try { anchor = parseAnchor(t.anchor); } catch { continue; }
    const messages = t.messages.flatMap((m: unknown): CommentMessage[] => {
      const x = m as Record<string, unknown> | null;
      if (!x || typeof x.id !== 'string' || (x.by !== 'owner' && x.by !== 'session') || typeof x.text !== 'string' || typeof x.at !== 'number') return [];
      const d = x.delivery as Record<string, unknown> | undefined;
      const delivery: Delivery | undefined = d && typeof d.state === 'string' && ['draft', 'unconfirmed', 'sent', 'steered', 'queued', 'failed', 'cancelled'].includes(d.state)
        ? { state: d.state as Delivery['state'], ...(typeof d.run === 'string' ? { run: d.run } : {}), ...(typeof d.error === 'string' ? { error: d.error } : {}) } : undefined;
      return [{ id: x.id, by: x.by, text: x.text, at: x.at, ...(delivery ? { delivery } : {}), ...(typeof x.item === 'string' ? { item: x.item } : {}) }];
    });
    if (messages.length > 0) out.push({ id: t.id, anchor, resolved: t.resolved === true, createdAt: t.createdAt, messages });
  }
  return out;
}

// ── Routing ─────────────────────────────────────────────────────────────────────────────────

export interface Delivered { delivery: Delivery; note: string }

/** Sends a comment's message to its session through the chats' own send path (ChatControl, as
    the owner, when "now"), and says how it went. A refusal is kept on the thread, not thrown: the
    comment is the owner's and stays. */
export async function deliverComment(control: ChatControlDeps, sessionId: string, prompt: string, attachments: string[] = []): Promise<Delivered> {
  const when = control.session(sessionId)?.owner === 'elsewhere' ? 'after_turn' : 'now';
  let receipt;
  try {
    receipt = await new ChatControl(control, 'owner').deliverMessage(sessionId, { prompt, attachments, when });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return { delivery: { state: 'failed', error }, note: `Not sent: ${error}` };
  }
  if (receipt.state === 'queued') {
    return { delivery: { state: 'queued', run: receipt.run }, note: `Queued (${receipt.reason}): it goes out by itself once the session is free.` };
  }
  if (receipt.state === 'steered') return { delivery: { state: 'steered' }, note: 'Sent into its running turn: it reads it as it goes.' };
  return { delivery: { state: 'sent' }, note: 'Sent: it starts a turn on it now.' };
}

/** A queued comment may be called gone only this long after it was queued (the queue's views are a moment behind). */
const QUEUE_SETTLE_MS = 3000;

/** Queued comments whose run has since gone out (sent) or been taken back (cancelled). Returns the
    same list when nothing changed. */
export function settleDeliveries(threads: readonly CommentThread[], runs: readonly RunView[], now: number): readonly CommentThread[] {
  let changed = false;
  const next = threads.map((t) => {
    let touched = false;
    const messages = t.messages.map((m) => {
      if (m.delivery?.state !== 'queued' || !m.delivery.run) return m;
      const run = runs.find((r) => r.id === m.delivery!.run);
      let state: Delivery['state'] | null = null;
      if (run?.status === 'started') state = 'sent';
      else if (run?.status === 'blocked' && run.error) state = 'failed';
      else if (!run && now - m.at > QUEUE_SETTLE_MS) state = 'cancelled';
      if (state === null) return m;
      touched = true;
      return { ...m, delivery: { state, ...(state === 'failed' && run?.error ? { error: run.error } : {}) } };
    });
    if (!touched) return t;
    changed = true;
    return { ...t, messages };
  });
  return changed ? next : threads;
}

// ── Replies ─────────────────────────────────────────────────────────────────────────────────

const MAX_REPLY = 4000;

/** Links the session's answers back to the threads: an answer that names a comment's id belongs
    to that thread; an answer that names none belongs to the one comment waiting for an answer,
    when exactly one is. Returns the same list when nothing changed. */
export function linkReplies(threads: readonly CommentThread[], items: readonly ChatItem[]): readonly CommentThread[] {
  if (threads.length === 0) return threads;
  const known = new Map(threads.filter(t => !isReviewDraft(t)).map((t) => [t.id, t]));
  const replies = new Map<string, CommentMessage[]>();
  const confirmed = new Set<string>();
  const add = (thread: string, item: Extract<ChatItem, { kind: 'assistant' }>) => {
    const list = replies.get(thread) ?? [];
    if (!list.some((m) => m.item === item.id)) list.push({ id: `r-${item.id}`, by: 'session', text: item.text.trim().slice(0, MAX_REPLY), at: item.at, item: item.id });
    replies.set(thread, list);
  };
  // Comments delivered and not answered yet, in the order they arrived.
  let waiting: string[] = [];
  for (const item of items) {
    if (item.kind === 'user') {
      for (const id of commentIdsIn(item.text)) {
        const thread = known.get(id);
        if (!thread) continue;
        if (!waiting.includes(id)) waiting.push(id);
        const first = thread.messages[0];
        if (first?.delivery?.state === 'unconfirmed' && item.text.includes(steeringMessage(thread, first.text))) confirmed.add(id);
      }
      continue;
    }
    if (item.kind !== 'assistant' || item.streaming || item.commentary || item.text.trim() === '') continue;
    const named = commentIdsIn(item.text).filter((id) => known.has(id));
    if (named.length > 0) {
      for (const id of named) add(id, item);
      waiting = waiting.filter((id) => !named.includes(id));
    } else if (waiting.length === 1) {
      add(waiting[0]!, item);
      waiting = [];
    }
  }
  if (replies.size === 0 && confirmed.size === 0) return threads;
  let changed = false;
  const next = threads.map((t) => {
    const found = replies.get(t.id);
    let messages = t.messages;
    if (confirmed.has(t.id)) {
      messages = messages.map((m, i) => i === 0 ? { ...m, delivery: { state: 'sent' } } : m);
      changed = true;
    }
    if (!found) return messages === t.messages ? t : { ...t, messages };
    const kept = messages.filter((m) => m.by !== 'session' || !found.some((f) => f.item === m.item));
    const merged = [...kept, ...found].sort((a, b) => a.at - b.at);
    if (messages === t.messages && merged.length === t.messages.length && merged.every((m, i) => m.id === t.messages[i]!.id && m.text === t.messages[i]!.text)) return t;
    changed = true;
    return { ...t, messages: merged };
  });
  return changed ? next : threads;
}
