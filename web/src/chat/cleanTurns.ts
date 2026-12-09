// Clean answers (Settings → Agents): once a turn has finished, the thread shows its final answer and
// folds everything that led to it (narration, tool calls, command groups, thinking) into one
// "Process · N steps · 4m 12s" disclosure above the answer. While a turn runs (or waits on the
// owner) the same disclosure is one live line: typing dots and the step it is on (liveTurn).
//
// Never folded: approvals, questions to the owner, notices (errors, Stopped, a limit), an API error
// written as an answer, the owner's own Stop line, the canvas agent's widgets and calls that made an
// image. The thread's closing divider, its "To look at" list and the interruption footer are drawn
// outside the turn's items and stay as they are.
import type { ChatItem } from '../../../shared/chat.ts';
import { finalAnswer } from '../../../shared/finalAnswer.ts';
export { finalAnswer } from '../../../shared/finalAnswer.ts';
import { isWidgetTool } from '../agui/Widget.tsx';

type Tool = Extract<ChatItem, { kind: 'tool' }>;

/** The owner pressed Stop in Claude Code: a user line that is part of the turn it ended. */
export const MANUAL_STOP = /^\[Request interrupted by user/;

/** What a finished turn folds. */
export interface FoldedTurn {
  /** The turn's prompt id, or its first item's id when the page starts mid-turn: the key its
      expansion is remembered by. */
  key: string;
  /** The first item after the prompt: the disclosure is drawn where it would be. */
  headId: string;
  /** The items the disclosure holds (process), hidden while it is closed. */
  hidden: Set<string>;
  /** How many steps the disclosure holds. */
  steps: number;
  /** From the prompt to the turn's last item; null without the prompt or under a second. */
  tookMs: number | null;
  /** A turn that ended on tools with no prose after them: one line saying what it did. */
  summary: string | null;
  /** The final answer's items, in order (empty for a turn that ended on tools). */
  answer: string[];
  /** A turn still under way: its disclosure is the live line, saying the step it is on. */
  live?: LiveStep;
  /** Nothing has come back yet: the line goes right after the prompt (`headId`), not in its place. */
  afterHead?: true;
}

/** The step a running turn is on. `id`: the item it describes, null before the first one;
    a new id is a new step (the line rolls to it), the same id only updates its words. */
export interface LiveStep { id: string | null; text: string; working: boolean }

/** An item that stays in sight whatever the turn shows. */
export function keptInSight(i: ChatItem): boolean {
  switch (i.kind) {
    case 'approval': case 'question': case 'notice': return true;
    case 'user': return MANUAL_STOP.test(i.text);
    case 'assistant': return /^API Error:/.test(i.text.trim());
    case 'tool': return (isWidgetTool(i) && i.status !== 'failed' && i.status !== 'denied') || i.name === 'image_generation' || (i.media?.length ?? 0) > 0;
    default: return false;
  }
}

const NOUNS: Record<Tool['tool'], [string, string, string]> = {
  command: ['Ran', 'command', 'commands'], read: ['Read', 'file', 'files'], edit: ['Edited', 'file', 'files'],
  search: ['Ran', 'search', 'searches'], web: ['Ran', 'web search', 'web searches'],
  mcp: ['Made', 'tool call', 'tool calls'], other: ['Made', 'tool call', 'tool calls'],
};

/** "Ran 5 commands, edited 3 files": what a turn that ended on tools did. Edits count files. */
export function toolSummary(tools: readonly Tool[]): string {
  const parts = new Map<string, { verb: string; one: string; many: string; n: number }>();
  const edited = new Set<string>();
  for (const t of tools) {
    if (t.tool === 'edit' || t.diffs.length > 0) {
      for (const d of t.diffs) edited.add(d.path);
      if (t.diffs.length === 0) edited.add(t.target || t.id);
      continue;
    }
    const [verb, one, many] = NOUNS[t.tool];
    const key = `${verb} ${many}`;
    const p = parts.get(key);
    if (p) p.n++; else parts.set(key, { verb, one, many, n: 1 });
  }
  if (edited.size > 0) parts.set('edit', { verb: 'Edited', one: 'file', many: 'files', n: edited.size });
  const out = [...parts.values()].map((p, n) => `${n === 0 ? p.verb : p.verb.toLowerCase()} ${p.n} ${p.n === 1 ? p.one : p.many}`);
  return out.length > 0 ? out.join(', ') : 'Finished without a written answer';
}

/** The finished turns of a thread and what each folds. `resting`: no turn is running, so the last
    turn is finished too. A turn still streaming, or one with nothing to fold, is left out. */
export function foldedTurns(items: readonly ChatItem[], resting: boolean): FoldedTurn[] {
  const starts: number[] = [];
  items.forEach((it, n) => { if (n === 0 || (it.kind === 'user' && !MANUAL_STOP.test(it.text))) starts.push(n); });
  const out: FoldedTurn[] = [];
  starts.forEach((start, t) => {
    const end = starts[t + 1] ?? items.length;
    if (end === items.length && !resting) return;
    const turn = items.slice(start, end);
    const prompt = turn[0]!.kind === 'user' && !MANUAL_STOP.test(turn[0]!.text) ? turn[0]! : null;
    const response = prompt ? turn.slice(1) : turn;
    if (response.length === 0 || response.some((i) => (i.kind === 'assistant' || i.kind === 'reasoning') && i.streaming)) return;
    // A question or approval still open is the turn's live state, not a finished one.
    if (response.some((i) => (i.kind === 'approval' && i.status === 'pending') || (i.kind === 'question' && i.status === 'pending'))) return;
    const answerIds = finalAnswer(response).map((i) => i.id);
    const answer = new Set(answerIds);
    const hidden = new Set<string>();
    let steps = 0;
    for (const i of response) {
      if (answer.has(i.id) || keptInSight(i)) continue;
      hidden.add(i.id);
      if (i.kind === 'reasoning' && !i.text.trim()) continue;
      steps++;
    }
    if (steps === 0) return;
    const took = prompt ? response[response.length - 1]!.at - prompt.at : 0;
    out.push({
      key: (prompt ?? turn[0]!).id, headId: response[0]!.id, hidden, steps, tookMs: took >= 1000 ? took : null,
      summary: answer.size === 0 ? toolSummary(response.filter((i): i is Tool => i.kind === 'tool')) : null, answer: answerIds,
    });
  });
  return out;
}

const base = (path: string): string => path.split('/').filter(Boolean).at(-1) ?? path;
const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** One line saying what an item of a running turn is doing, or did. */
export function stepText(i: ChatItem): string {
  switch (i.kind) {
    case 'reasoning': {
      if (i.streaming) return 'Thinking';
      const s = i.durationMs === null ? 0 : Math.max(1, Math.round(i.durationMs / 1000));
      return s === 0 ? 'Thought' : s < 60 ? `Thought for ${s}s` : `Thought for ${Math.floor(s / 60)}m ${s % 60}s`;
    }
    case 'assistant': {
      // The newest thing it wrote: the last line with words, without Markdown's marks.
      const lines = i.text.slice(-600).split('\n').map((l) => flat(l.replace(/[`*_#>|]+/g, ' ').replace(/^\s*(?:[-+]|\d+\.)\s+/, ''))).filter(Boolean);
      return lines.at(-1) ?? 'Writing';
    }
    case 'tool': {
      const running = i.status === 'running' || i.status === 'waiting';
      const target = flat(i.action?.target ?? i.target);
      const file = i.diffs.length > 0 ? i.diffs.map((d) => base(d.path)).join(', ') : base(target);
      // [while running, once done, what it acted on]
      const [doing, did, what] = ((): [string, string, string] => {
        switch (i.tool) {
          case 'edit': return ['Editing', 'Edited', file];
          case 'read': return ['Reading', 'Read', file];
          case 'command': return ['Running', 'Ran', target];
          case 'search': return ['Searching', 'Searched', target];
          case 'web': return ['Searching the web', 'Searched the web', target];
          default: return ['', '', flat(`${i.action?.name ?? i.name.replace(/^mcp__/, '').split(/__|\//).filter(Boolean).join(' ')} ${target}`)];
        }
      })();
      const join = (verb: string) => flat(verb === '' ? what : i.tool === 'web' && what ? `${verb}: ${what}` : `${verb} ${what}`);
      if (i.status === 'waiting') return `Waiting for you: ${what}`;
      if (i.status === 'denied') return `Denied: ${what}`;
      if (i.status === 'failed' || (i.exitCode !== null && i.exitCode !== 0)) return `Failed: ${what}`;
      return join(running ? doing : did);
    }
    case 'approval': return `Asks you: ${flat(i.title)}`;
    case 'question': return 'Asks you a question';
    case 'notice': return flat(i.text);
    case 'user': return flat(i.text);
  }
}

/** The thread's last turn while it is under way (`working`) or held on the owner, unless it has
    already folded as finished: what it has done so far folds behind one live line. Kept in sight as
    in a finished turn: approvals, questions, notices, media, widgets, and an answer Codex marks final. */
export function liveTurn(items: readonly ChatItem[], working: boolean): FoldedTurn | null {
  if (items.length === 0) return null;
  const start = Math.max(0, items.findLastIndex((i) => i.kind === 'user' && !MANUAL_STOP.test(i.text)));
  const prompt = items[start]!.kind === 'user' && !MANUAL_STOP.test((items[start] as { text: string }).text) ? items[start]! : null;
  const response = items.slice(prompt ? start + 1 : start);
  const hidden = new Set<string>();
  let steps = 0;
  let latest: ChatItem | null = null;
  for (const i of response) {
    if (keptInSight(i) || (i.kind === 'assistant' && i.final)) continue;
    hidden.add(i.id);
    if (i.kind === 'reasoning' && !i.streaming && !i.text.trim()) continue;
    if (i.kind === 'assistant' && !i.text.trim()) continue;
    steps++;
    latest = i;
  }
  const head = response[0] ?? null;
  if (!head && !prompt) return null;
  const held = response.some((i) => ((i.kind === 'approval' || i.kind === 'question') && i.status === 'pending') || (i.kind === 'tool' && i.status === 'waiting'));
  const now = response.at(-1)?.at ?? prompt!.at;
  const took = prompt ? now - prompt.at : 0;
  return {
    key: (prompt ?? head!).id, headId: (head ?? prompt!).id, hidden, steps, tookMs: took >= 1000 ? took : null, summary: null, answer: [],
    // Held on the owner (an approval or a question still open): no typing dots, it is not working.
    live: { id: latest?.id ?? null, text: latest ? stepText(latest) : 'Working', working: working && !held },
    ...(head ? {} : { afterHead: true as const }),
  };
}

// Which turns the owner opened, per session, kept across relaunches (the newest few hundred).
const OPEN_KEY = 'agent-canvas.chat.openProcess';
const OPEN_MAX = 400;
let opened: string[] | null = null;

function openList(): string[] {
  if (opened) return opened;
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(OPEN_KEY) ?? '[]') as unknown;
    opened = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(-OPEN_MAX) : [];
  } catch { opened = []; }
  return opened;
}

export function processOpen(sessionId: string, turnKey: string): boolean {
  return openList().includes(`${sessionId}\n${turnKey}`);
}

export function setProcessOpen(sessionId: string, turnKey: string, open: boolean): void {
  const id = `${sessionId}\n${turnKey}`;
  const list = openList().filter((x) => x !== id);
  if (open) list.push(id);
  opened = list.slice(-OPEN_MAX);
  try { globalThis.localStorage?.setItem(OPEN_KEY, JSON.stringify(opened)); } catch { /* private mode: this run only */ }
}
