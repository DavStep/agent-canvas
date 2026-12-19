// Applies one ChatUpdate to a ChatState. Pure and import-free so the page uses the same code
// as the main process: both sides then agree on what a chat holds.
import type { ChatItem, ChatState, ChatUpdate } from './chat.ts';

/** A tool's output keeps its last 256 KB: a dev server or a test run can print for hours, and
    the output is held in main, in the page and shown twice. */
export const MAX_OUTPUT = 256 * 1024;
export const TRIMMED = '… earlier output trimmed\n';
/** How far into the kept part a cut may move to start at a whole line. */
const LINE_SLACK = 4096;

type Tool = Extract<ChatItem, { kind: 'tool' }>;

/** The tool with `output` as its output, kept to its last MAX_OUTPUT characters behind one
    marker, and `outputDropped` counting every character the cap has dropped from it so far. */
function capTool(item: Tool, output: string): Tool {
  if (output.length <= MAX_OUTPUT) return { ...item, output };
  const body = output.startsWith(TRIMMED) ? output.slice(TRIMMED.length) : output;
  if (body.length <= MAX_OUTPUT) return { ...item, output: TRIMMED + body };
  let kept = body.slice(-MAX_OUTPUT);
  const nl = kept.indexOf('\n');
  if (nl !== -1 && nl < LINE_SLACK && nl < kept.length - 1) kept = kept.slice(nl + 1);
  // A V8 substring can retain the entire original string. Detach a small tail from a
  // large result without copying the ordinary, already bounded streaming buffer on every append.
  if (output.length > 2 * MAX_OUTPUT) kept = structuredClone(kept);
  return { ...item, output: TRIMMED + kept, outputDropped: (item.outputDropped ?? 0) + body.length - kept.length };
}

// Keep the cut end separate from incoming chunks. Slicing a freshly concatenated
// string would flatten the entire 256 KiB on every write. Rebase periodically to
// bound both the backing string and the chain of small chunks. The public output
// remains an ordinary string, including through IPC and history replacements.
const rolling = new WeakMap<Tool, { front: string; back: string; writes: number }>();

function appendOutput(item: Tool, chunk: string): Tool {
  const prior = rolling.get(item);
  if (prior && prior.writes < 256) {
    const back = prior.back + chunk;
    let cut = Math.max(0, prior.front.length + back.length - MAX_OUTPUT);
    // If the line boundary could fall in the new chunks, rebase instead.
    if (cut + LINE_SLACK <= prior.front.length) {
      if (cut) {
        const nl = prior.front.slice(cut, cut + LINE_SLACK).indexOf('\n');
        if (nl >= 0) cut += nl + 1;
      }
      const front = prior.front.slice(cut);
      const next = { ...item, output: TRIMMED + front + back, outputDropped: item.outputDropped! + cut };
      rolling.set(next, { front, back, writes: prior.writes + 1 });
      return next;
    }
  }
  const next = capTool(item, (item.output ?? '') + chunk);
  if (next.outputDropped && next.output?.startsWith(TRIMMED)) {
    rolling.set(next, { front: next.output.slice(TRIMMED.length), back: '', writes: 0 });
  }
  return next;
}

function appended(item: ChatItem, field: 'text' | 'output', chunk: string): ChatItem | null {
  if (field === 'text' && (item.kind === 'assistant' || item.kind === 'reasoning')) return { ...item, text: item.text + chunk };
  if (field === 'output' && item.kind === 'tool') return appendOutput(item, chunk);
  return null;
}

/** An upserted tool whose output is not the one this side holds (a final output, or a tool
    rebuilt around a new result) drops the count it may carry over by spreading: that counted
    the drops of the output it replaced. The same output (a status change) keeps it. */
function ownCount(before: ChatItem | undefined, item: ChatItem): ChatItem {
  if (item.kind !== 'tool' || item.outputDropped === undefined || before?.kind !== 'tool' || before.output === item.output) return item;
  // A history reader can send an already trimmed replacement. Its count travels with its tail.
  if (item.output?.startsWith(TRIMMED)) return item;
  const { outputDropped: _replaced, ...rest } = item;
  return rest;
}

export function capChatItem(item: ChatItem): ChatItem {
  if (item.kind !== 'tool' || item.output === null || item.output.length <= MAX_OUTPUT) return item;
  if (item.outputDropped && item.output.length <= MAX_OUTPUT + TRIMMED.length && item.output.startsWith(TRIMMED)) return item;
  return capTool(item, item.output);
}

/** Codex async replies can arrive live, in another app, or on a different history page.
    Match only explicit replies to the question IDs they carry. */
function resolveQuestionReplies(items: ChatItem[]): ChatItem[] {
  const replies = new Map<string, string>();
  for (const item of items) {
    if (item.kind === 'user' && item.questionAnswers) {
      for (const [id, answer] of Object.entries(item.questionAnswers)) replies.set(id, answer);
    }
  }
  if (!replies.size) return items;
  return items.map(item => {
    if (item.kind !== 'question' || !item.replyAsMessage || item.status !== 'pending') return item;
    const answers: Record<string, string> = Object.assign(Object.create(null), item.answers);
    let changed = false;
    for (const q of item.questions) {
      const answer = replies.get(q.id);
      if (answer !== undefined && answer !== answers[q.id]) {
        answers[q.id] = answer;
        changed = true;
      }
    }
    if (!changed) return item;
    return { ...item, answers, status: item.questions.every(q => Object.hasOwn(answers, q.id)) ? 'answered' : 'pending' };
  });
}

/** History can replay the original pending prompt after its reply has been accepted.
    Carry confirmed answers only to the same request and question IDs. */
function keepQuestionAnswers(before: ChatItem | undefined, item: ChatItem): ChatItem {
  if (item.kind !== 'question' || item.status !== 'pending' || before?.kind !== 'question') return item;
  if (!item.replyAsMessage) return before.at === item.at && before.status !== 'pending' ? before : item;
  if (!before.replyAsMessage || !before.answers) return item;
  const answers = Object.fromEntries(item.questions.flatMap(q => Object.hasOwn(before.answers!, q.id)
    ? [[q.id, before.answers![q.id]!]] : []));
  if (!Object.keys(answers).length) return item;
  const merged = { ...answers, ...item.answers };
  return { ...item, answers: merged, status: item.questions.every(q => Object.hasOwn(merged, q.id)) ? 'answered' : 'pending' };
}

function upsert(before: ChatItem[], incoming: ChatItem): ChatItem[] {
  const at = before.findIndex(i => i.id === incoming.id);
  const item = capChatItem(ownCount(before[at], keepQuestionAnswers(before[at], incoming)));
  const items = at === -1 ? [...before, item] : before.with(at, item);
  const hasReplies = (item.kind === 'user' && item.questionAnswers !== undefined) || (item.kind === 'question' && item.replyAsMessage);
  return hasReplies ? resolveQuestionReplies(items) : items;
}

// Consecutive chunks usually target the same item. Only the next immutable array
// knows its cursor. A prepend, reset or upsert gets a fresh lookup, and the map
// does not retain closed chats. The first matching ID still wins on overlapping pages.
const appendCursor = new WeakMap<ChatItem[], number>();

export function applyUpdate(state: ChatState, u: ChatUpdate): ChatState {
  return applyMirroredUpdate(state, u);
}

/** In-process only. Reuse the engine's work when the hub mirrors the exact
    same immutable array. A chat with local notes still applies the delta. */
export type AppliedItems = { before: ChatItem[]; after: ChatItem[] };

export function applyMirroredUpdate(state: ChatState, u: ChatUpdate, applied?: AppliedItems): ChatState {
  const shared = applied && applied.before === state.items ? applied.after : undefined;
  switch (u.op) {
    case 'reset': {
      const prior = new Map(state.sessionId === u.state.sessionId ? state.items.filter(i => i.kind === 'question').map(i => [i.id, i]) : []);
      const items = resolveQuestionReplies(u.state.items.map(item => capChatItem(keepQuestionAnswers(prior.get(item.id), item))));
      return items.some((item, i) => item !== u.state.items[i]) ? { ...u.state, items } : u.state;
    }
    case 'upsert': {
      const items = shared ?? upsert(state.items, u.item);
      // A new message from the owner answers the guess at it: the guess is spent.
      const spent = items.length > state.items.length && u.item.kind === 'user' && state.nextPrompt != null;
      return { ...state, items, ...(spent ? { nextPrompt: null } : {}) };
    }
    case 'append': {
      if (shared) return shared === state.items ? state : { ...state, items: shared };
      // A chunk for an item this side never saw (dropped, or before a reset) is ignored.
      const last = appendCursor.get(state.items);
      const at = last !== undefined && state.items[last]?.id === u.id ? last : state.items.findIndex(i => i.id === u.id);
      const current = state.items[at];
      const next = current ? appended(current, u.field, u.chunk) : null;
      if (!next) return state;
      const items = state.items.with(at, next);
      appendCursor.set(items, at);
      return { ...state, items };
    }
    case 'older':
      return { ...state, items: shared ?? resolveQuestionReplies([...u.items.map(capChatItem), ...state.items]), hasOlder: u.hasOlder };
    case 'meta': {
      // A turn starting (the owner's or one the provider began itself) makes the last guess stale.
      const stale = u.patch.turn === 'running' && state.turn !== 'running' && state.nextPrompt != null && u.patch.nextPrompt === undefined;
      const ended = u.patch.turn === 'idle' && state.turnProfile != null;
      // The patch's type has no items, but it crosses IPC: never let one through.
      return { ...state, ...u.patch, ...(stale ? { nextPrompt: null } : {}), ...(ended ? { turnProfile: null } : {}), items: state.items };
    }
  }
}

// Native model and effort changes are applied together on the next turn. Keep the
// original values across multiple picks so switching back clears the corresponding hint.
export function profileUpdate(state: ChatState, model: string, effort: string): ChatUpdate {
  const turnProfile = state.turn === 'running'
    ? state.turnProfile ?? { model: state.model, effort: state.effort ?? null } : null;
  return { op: 'meta', patch: { model, effort, turnProfile } };
}

/** Apply before notifying subscribers so a multi-megabyte provider result crosses IPC only
    as the retained tail. Ordinary streaming deltas stay small and incremental. */
export function applyEngineUpdate(chat: { state: ChatState; emit: ((u: ChatUpdate, applied?: AppliedItems) => void) | null }, u: ChatUpdate): void {
  const before = chat.state.items;
  chat.state = applyUpdate(chat.state, u);
  if (!chat.emit) return;
  const applied = { before, after: chat.state.items };
  switch (u.op) {
    case 'reset':
      chat.emit({ ...u, state: chat.state });
      return;
    case 'older':
      chat.emit({ ...u, items: chat.state.items.slice(0, u.items.length) }, applied);
      return;
    case 'upsert':
      if (u.item.kind === 'tool' && (u.item.output?.length ?? 0) > MAX_OUTPUT) {
        const item = chat.state.items.find(i => i.id === u.item.id)!;
        chat.emit({ op: 'upsert', item }, applied);
        return;
      }
      break;
    case 'append':
      if (u.field === 'output' && u.chunk.length > MAX_OUTPUT) {
        const item = chat.state.items.find(i => i.id === u.id);
        if (item) chat.emit({ op: 'upsert', item }, applied);
        return;
      }
      break;
  }
  chat.emit(u, applied);
}
