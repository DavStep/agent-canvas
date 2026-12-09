import { describe, expect, it } from 'vitest';
import type { ChatItem } from '../../../shared/chat.ts';
import { finalAnswer, foldedTurns, liveTurn, stepText, toolSummary } from './cleanTurns.ts';
import { threadBlocks } from './Thread.tsx';

const T0 = Date.UTC(2026, 10, 29, 9, 0, 0);
let n = 0;
const at = (s: number) => T0 + s * 1000;
const user = (text: string, s = 0): ChatItem => ({ kind: 'user', id: `u${++n}`, at: at(s), text, images: [] } as ChatItem);
const say = (text: string, s: number, extra: Partial<Extract<ChatItem, { kind: 'assistant' }>> = {}): ChatItem =>
  ({ kind: 'assistant', id: `a${++n}`, at: at(s), text, streaming: false, ...extra });
const think = (s: number): ChatItem => ({ kind: 'reasoning', id: `r${++n}`, at: at(s), text: 'Thinking it over', streaming: false, durationMs: 1000 });
const tool = (s: number, kind: Extract<ChatItem, { kind: 'tool' }>['tool'] = 'command', more: Partial<Extract<ChatItem, { kind: 'tool' }>> = {}): ChatItem =>
  ({ kind: 'tool', id: `t${++n}`, at: at(s), tool: kind, name: kind === 'command' ? 'Bash' : kind, target: `x${n}`, status: 'done', output: '', exitCode: 0, diffs: [], ...more });
const notice = (text: string, s: number, level: 'info' | 'error' = 'error'): ChatItem => ({ kind: 'notice', id: `n${++n}`, at: at(s), level, text } as ChatItem);
const approval = (s: number, status: 'pending' | 'allowed' = 'allowed'): ChatItem =>
  ({ kind: 'approval', id: `p${++n}`, at: at(s), toolItemId: null, title: 'Run npm test?', detail: '', alwaysLabel: null, status });
const question = (s: number, status: 'pending' | 'answered' = 'answered'): ChatItem =>
  ({ kind: 'question', id: `q${++n}`, at: at(s), questions: [], status } as unknown as ChatItem);

const ids = (items: ChatItem[]) => items.map((i) => i.id);

describe('clean answers: which items a finished turn folds', () => {
  it('Claude: narration and commands fold; the prose after the last call is the answer', () => {
    const turn = [user('Fix the logo'), say('The glow branch already contains it. Confirming:', 5), tool(6), say('Checking the reflog:', 20), tool(21), tool(22),
      think(30), say('Released 0.2.28. Main has the fix on top of the glow commit.', 252)];
    const [f] = foldedTurns(turn, true);
    expect(f).toMatchObject({ key: turn[0]!.id, headId: turn[1]!.id, steps: 6, tookMs: 252_000, summary: null, answer: [turn[7]!.id] });
    expect([...f!.hidden]).toEqual(ids(turn.slice(1, 7)));
  });

  it("Codex: its commentary folds and its final answer stays, even when commentary follows the last call", () => {
    const turn = [user('Why is it slow?'), say('Looking at the profile.', 2, { commentary: true }), tool(3, 'read'),
      say('One more check.', 9, { commentary: true }), say('The idle board re-renders every poll.', 10)];
    const [f] = foldedTurns(turn, true);
    expect(f!.answer).toEqual([turn[4]!.id]);
    expect([...f!.hidden]).toEqual(ids(turn.slice(1, 4)));
  });

  it('ACP: the answer is several prose chunks after the last call, kept together', () => {
    const turn = [user('Summarise'), tool(1, 'read'), say('Part one.', 2), say('Part two.', 3)];
    expect(finalAnswer(turn.slice(1)).map((i) => i.id)).toEqual(ids(turn.slice(2)));
    expect(foldedTurns(turn, true)[0]!.steps).toBe(1);
  });

  it('a turn that ended on tools folds them all and says what it did', () => {
    const turn = [user('Tidy up'), say('Running the checks:', 1), tool(2), tool(3), tool(4),
      tool(5, 'edit', { diffs: [{ path: 'a.ts' }, { path: 'b.ts' }] as never }), tool(6, 'edit', { diffs: [{ path: 'a.ts' }, { path: 'c.ts' }] as never })];
    const [f] = foldedTurns(turn, true);
    expect(f!.answer).toEqual([]);
    expect(f!.summary).toBe('Ran 3 commands, edited 3 files');
    expect(f!.steps).toBe(6);
  });

  it('never folds approvals, questions, errors, a Stop line or an API error', () => {
    const turn = [user('Ship it'), say('Running tests:', 1), approval(2), tool(3), question(4), say('API Error: overloaded', 5),
      notice('Error: the process ended', 6), user('[Request interrupted by user]', 7), say('Stopped before pushing.', 8)];
    const [f] = foldedTurns(turn, true);
    // The Stop line belongs to the turn it ended; it is not a new prompt.
    expect(foldedTurns(turn, true)).toHaveLength(1);
    expect([...f!.hidden]).toEqual([turn[1]!.id, turn[3]!.id]);
    for (const kept of [2, 4, 5, 6, 7, 8]) expect(f!.hidden.has(turn[kept]!.id)).toBe(false);
  });

  it('a running turn, a streaming answer or an open question or approval does not fold', () => {
    const done = [user('One'), tool(1), say('First answer.', 2)];
    const running = [user('Two', 3), say('Looking:', 4), tool(5)];
    expect(foldedTurns([...done, ...running], false).map((f) => f.key)).toEqual([done[0]!.id]);
    expect(foldedTurns([...done, ...running], true).map((f) => f.key)).toEqual([done[0]!.id, running[0]!.id]);
    expect(foldedTurns([user('x'), tool(1), say('partial', 2, { streaming: true })], true)).toEqual([]);
    expect(foldedTurns([user('x'), tool(1), approval(2, 'pending')], true)).toEqual([]);
    expect(foldedTurns([user('x'), tool(1), question(2, 'pending')], true)).toEqual([]);
  });

  it('an interrupted or limit-hit turn folds its steps but keeps its notice and limit line in sight', () => {
    const turn = [user('Go'), say('Working:', 1), tool(2), say("You've hit your 5-hour limit · resets 11:10pm", 3)];
    const [f] = foldedTurns(turn, true);
    expect(f!.answer).toEqual([turn[3]!.id]);
    const cut = [user('Go'), say('Working:', 1), tool(2), notice('Interrupted: usage limit', 3)];
    const [g] = foldedTurns(cut, true);
    expect(g!.hidden.has(cut[3]!.id)).toBe(false);
    expect(g!.summary).toBe('Ran 1 command');
  });

  it('a turn with nothing but its answer has nothing to fold', () => {
    expect(foldedTurns([user('Hi'), say('Hello.', 1)], true)).toEqual([]);
  });

  it('toolSummary names each kind once', () => {
    expect(toolSummary([tool(1, 'read'), tool(2, 'read'), tool(3, 'search'), tool(4, 'web')] as never)).toBe('Read 2 files, ran 1 search, ran 1 web search');
  });
});

describe('clean answers: what the thread draws', () => {
  const turn = [user('Fix it'), say('Checking:', 1), tool(2), tool(3), say('Fixed in main.ts.', 60)];
  const types = (b: ReturnType<typeof threadBlocks>) => b.map((x) => x.type);

  it('closed: the prompt, who, the Process row and the answer, and none of the hidden items', () => {
    const blocks = threadBlocks(turn, at(100), { turns: foldedTurns(turn, true), isOpen: () => false });
    expect(types(blocks)).toEqual(['day', 'item', 'who', 'process', 'item']);
    expect(JSON.stringify(blocks)).not.toContain('Checking:');
  });

  it('open: the blocks of the old view, with the Process row above them', () => {
    const old = threadBlocks(turn, at(100));
    const open = threadBlocks(turn, at(100), { turns: foldedTurns(turn, true), isOpen: () => true });
    expect(open.filter((b) => b.type !== 'process')).toEqual(old);
    expect(types(open).indexOf('process')).toBe(types(open).indexOf('who') + 1);
  });

  it('open: an Activity disclosure does not nest inside the Process; command groups stay', () => {
    const codex = [user('Why?'), say('Looking.', 1, { commentary: true }), tool(2, 'read'), tool(3), say('Because.', 9)];
    expect(types(threadBlocks(codex, at(100)))).toContain('work');
    const open = threadBlocks(codex, at(100), { turns: foldedTurns(codex, true), isOpen: () => true });
    expect(types(open)).toEqual(['day', 'item', 'who', 'process', 'item', 'tools', 'item']);
  });

  it('off: unchanged', () => {
    expect(threadBlocks(turn, at(100), undefined)).toEqual(threadBlocks(turn, at(100)));
  });
});

describe('clean answers: a running turn is one live line', () => {
  const types = (b: ReturnType<typeof threadBlocks>) => b.map((x) => x.type);

  it('folds what it has done so far and names the newest step', () => {
    const turn = [user('Fix it'), say('Checking:', 1), tool(2), tool(3, 'edit', { target: 'src/a/main.ts', status: 'running' })];
    const live = liveTurn(turn, true)!;
    expect(live.key).toBe(turn[0]!.id);
    expect(live.steps).toBe(3);
    expect(live.live).toEqual({ id: turn[3]!.id, text: 'Editing main.ts', working: true });
    const blocks = threadBlocks(turn, at(100), { turns: [live], isOpen: () => false });
    expect(types(blocks)).toEqual(['day', 'item', 'who', 'process']);
    expect(JSON.stringify(blocks)).not.toContain('Checking:');
  });

  it('keeps in sight what a finished turn keeps, and a Codex final answer', () => {
    const turn = [user('Ship'), tool(1), approval(2, 'pending'), say('Done.', 3, { final: true })];
    const live = liveTurn(turn, true)!;
    expect([...live.hidden]).toEqual([turn[1]!.id]);
    // Waiting on the owner's approval: not working, so no typing dots.
    expect(live.live!.working).toBe(false);
  });

  it('before anything comes back: Working, right after the prompt', () => {
    const turn = [user('Go')];
    const live = liveTurn(turn, true)!;
    expect(live.live).toEqual({ id: null, text: 'Working', working: true });
    expect(types(threadBlocks(turn, at(100), { turns: [live], isOpen: () => false }))).toEqual(['day', 'item', 'who', 'process']);
  });

  it('says each step in a few words', () => {
    expect(stepText(tool(1, 'command', { target: 'npm   test', status: 'running' }))).toBe('Running npm test');
    expect(stepText(tool(1, 'command', { target: 'npm test', exitCode: 1 }))).toBe('Failed: npm test');
    expect(stepText(tool(1, 'read', { target: '/x/y/z.ts' }))).toBe('Read z.ts');
    expect(stepText(say('First.\n\n- **Now** the `second` line', 1))).toBe('Now the second line');
    expect(stepText({ kind: 'reasoning', id: 'r', at: 0, text: '', streaming: true, durationMs: null })).toBe('Thinking');
  });
});
