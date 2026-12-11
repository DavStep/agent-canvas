// What each finished turn in a thread amounts to (shared/outcome.ts), keyed by the first item of its
// final answer: that item draws the badge above itself and leaves its Outcome line out. A turn
// still running, still streaming, or waiting on an approval or a question has no outcome yet.
// The chat's badge and closing divider (web/src/chat/Thread.tsx) and the cards of engines that keep
// no transcript the app can read (ACP, server/engines/acp) read the same rule, so a card never says
// Done while its chat says Blocked.
import type { ChatItem } from './chat.ts';
import { turnOutcome, type Outcome, type TurnStep } from './outcome.ts';
import { finalAnswer } from './finalAnswer.ts';

/** The owner pressed Stop in Claude Code: a user line that is part of the turn it ended. */
export const MANUAL_STOP = /^\[Request interrupted by user/;

type Tool = Extract<ChatItem, { kind: 'tool' }>;

/** A tool row as shared/outcome.ts reads it. */
export function toolStep(t: Tool): TurnStep {
  const ok = t.status === 'done' ? (t.exitCode === null || t.exitCode === 0) : t.status === 'failed' || t.status === 'denied' ? false : null;
  if (t.tool === 'edit' || t.diffs.length > 0) {
    const files = t.diffs.map((d) => d.path).filter((p) => p !== '');
    return { kind: 'edit', text: files.length > 0 ? files.join('\n') : t.target || t.name, ok };
  }
  if (t.tool === 'command') return { kind: 'command', text: t.target, ok };
  return { kind: 'tool', text: t.name, ok };
}

export function turnOutcomes(items: readonly ChatItem[], resting: boolean): Map<string, Outcome> {
  const out = new Map<string, Outcome>();
  const starts: number[] = [];
  items.forEach((it, n) => { if (n === 0 || (it.kind === 'user' && !MANUAL_STOP.test(it.text))) starts.push(n); });
  starts.forEach((start, t) => {
    const end = starts[t + 1] ?? items.length;
    if (end === items.length && !resting) return;
    const turn = items.slice(start, end);
    const response = turn[0]!.kind === 'user' && !MANUAL_STOP.test(turn[0]!.text) ? turn.slice(1) : turn;
    if (response.some((i) => ((i.kind === 'assistant' || i.kind === 'reasoning') && i.streaming)
      || (i.kind === 'approval' && i.status === 'pending') || (i.kind === 'question' && i.status === 'pending'))) return;
    const answer = finalAnswer(response);
    const first = answer[0];
    if (first?.kind !== 'assistant') return;
    const steps = response.filter((i): i is Tool => i.kind === 'tool').map(toolStep);
    const outcome = turnOutcome(answer.map((i) => (i.kind === 'assistant' ? i.text : '')).join('\n\n'), steps);
    if (outcome) out.set(first.id, outcome);
  });
  return out;
}

/** The outcome of the thread's last turn, once it has finished; undefined while it has none. */
export const lastTurnOutcome = (items: readonly ChatItem[]): Outcome | undefined => [...turnOutcomes(items, true).values()].at(-1);
