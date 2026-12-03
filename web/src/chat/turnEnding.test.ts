import { describe, expect, it } from 'vitest';
import type { ChatItem } from '../../../shared/chat.ts';
import { countdown, resetClock } from '../../../shared/interruption.ts';
import type { SessionInterruption } from '../../../shared/types.ts';
import { dividerLook, turnEnding } from './Thread.tsx';

const NOW = new Date(2026, 10, 17, 19, 50).getTime();
const user: ChatItem = { kind: 'user', id: 'u', at: NOW - 600_000, text: 'Fix it', images: [] };
const answer = (text: string): ChatItem => ({ kind: 'assistant', id: 'a', at: NOW - 60_000, text, streaming: false });

describe('turnEnding: the divider says how the turn really ended', () => {
  it('Done only for a normal finish', () => {
    expect(turnEnding([user, answer('All tests pass.')], null, NOW)).toEqual({ kind: 'done', label: 'Done', tookMs: 540_000 });
  });

  it('Answered when the turn answered a question and edited nothing', () => {
    const asked: ChatItem = { ...user, text: 'Where do the ad offers appear?' };
    const edit: ChatItem = { kind: 'tool', id: 't', at: NOW - 300_000, tool: 'edit', name: 'Edit', target: 'Mine.tsx', status: 'done', output: null, exitCode: null, diffs: [] };
    expect(turnEnding([asked, answer('In the Mine, in this order…')], null, NOW)?.label).toBe('Answered');
    // Changed: Done only once a check passed after the edit; else Unchecked.
    expect(turnEnding([asked, edit, answer('Moved them.')], null, NOW)?.label).toBe('Unchecked');
    const test: ChatItem = { kind: 'tool', id: 'c', at: NOW - 200_000, tool: 'command', name: 'Bash', target: 'npm test', status: 'done', output: '', exitCode: 0, diffs: [] };
    expect(turnEnding([asked, edit, test, answer('Moved them.')], null, NOW)?.label).toBe('Done');
  });

  it('says the word the outcome picks: Plan ready, Blocked, and an Answer only the agent declared', () => {
    const go: ChatItem = { ...user, text: 'Design the badge' };
    expect(turnEnding([go, answer('Outcome: Planned only\n\nThe design is in docs/badge.md.')], null, NOW)?.label).toBe('Plan ready');
    expect(turnEnding([go, answer('Proposal: a badge above each answer.')], null, NOW)?.label).toBe('Plan ready');
    expect(turnEnding([go, answer('Outcome: Blocked\n\nNo access to the repo.')], null, NOW)?.label).toBe('Blocked');
    expect(turnEnding([go, answer('Outcome: Answer only\n\nIt is already built.')], null, NOW)?.label).toBe('Answered');
    expect(turnEnding([go, answer('It is already built.')], null, NOW)?.label).toBe('Done');
  });

  it('Asks you when the answer ends by asking the owner something, as the card says', () => {
    // Work changed and checked, then a question: the question wins over Done.
    const edit: ChatItem = { kind: 'tool', id: 't', at: NOW - 300_000, tool: 'edit', name: 'Edit', target: 'Card.tsx', status: 'done', output: null, exitCode: null, diffs: [] };
    const test: ChatItem = { kind: 'tool', id: 'c', at: NOW - 200_000, tool: 'command', name: 'Bash', target: 'npm test', status: 'done', output: '', exitCode: 0, diffs: [] };
    const worked = (text: string) => turnEnding([user, edit, test, answer(text)], null, NOW)?.label;
    expect(worked('Fixed the card.\n\nShould I also update the docs?')).toBe('Asks you');
    expect(worked('Fixed the card. Two tests were already flaky on main.\n\nSay if you want me to look into those.')).toBe('Asks you');
    // A courtesy closing asks nothing.
    expect(worked('Fixed the card.\n\nLet me know if you need anything else.')).toBe('Done');
    // A plan's question is its go-ahead: still Plan ready.
    expect(turnEnding([user, answer('Outcome: Planned only\n\nThe design is in docs/badge.md.\n\nShall I build it?')], null, NOW)?.label).toBe('Plan ready');
  });

  it('regression: a Question block followed by a Suggestion is a Question, never Done; a Suggestion alone is', () => {
    const asks = 'Outcome: Changed · verified · branch base-army (not merged)\n\n- Updated the docs.\n\n'
      + 'Question: Should I merge `base-army` into main and commit?\n\nSuggestion: At venue 7 the knife hut needs rank 50.';
    expect(turnEnding([user, answer(asks)], null, NOW)).toMatchObject({ label: 'Question' });
    expect(dividerLook('Question')).toMatchObject({ icon: 'question' });
    expect(turnEnding([user, answer('It is already built.\n\nSuggestion: try venue 7.')], null, NOW)?.label).toBe('Done');
    // A plan's question is still its go-ahead.
    expect(turnEnding([user, answer('Outcome: Planned only\n\nThe design.\n\nQuestion: Build it?')], null, NOW)?.label).toBe('Plan ready');
  });

  it('Delegated when the turn handed its work to other sessions, with where it went', () => {
    const asked: ChatItem = { ...user, text: 'Can the globe sit lower on the canvas?' };
    const call = (id: string, name: string, target: string, output: string, status: 'done' | 'failed' = 'done'): ChatItem =>
      ({ kind: 'tool', id, at: NOW - 300_000, tool: 'mcp', name: `mcp__canvas__${name}`, target, status, output, exitCode: null, diffs: [] });
    const sent = call('t1', 'send_to_session', '2881ca08', 'Sent to One-row top bar and planet chat morph (2881ca08).');
    const ending = turnEnding([asked, sent, answer('I sent your note to the top bar session.')], null, NOW);
    expect(ending).toEqual({ kind: 'done', label: 'Delegated', tookMs: 540_000, handoffs: [{ id: '2881ca08', name: 'One-row top bar and planet chat morph' }] });
    // From the agent's own knowledge: still Answered.
    const overview = call('t0', 'canvas_overview', '', '11 sessions in 4 zones');
    expect(turnEnding([asked, overview, answer('It sits in the bottom-left corner.')], null, NOW)?.label).toBe('Answered');
    // A delegation that failed handed nothing: not Delegated.
    const failed = call('t2', 'send_to_session', '2881ca08', 'No session 2881ca08 on the canvas.', 'failed');
    expect(turnEnding([asked, failed, answer('That session is gone.')], null, NOW)).toEqual({ kind: 'done', label: 'Answered', tookMs: 540_000 });
    // Delegated and a question for the owner: the question wins, as on the card; the chips still say where it went.
    const both = turnEnding([asked, sent, answer('Sent. Should I also tell the orchestrator?')], null, NOW);
    expect(both?.label).toBe('Asks you');
    expect(both?.handoffs).toHaveLength(1);
    // Stopping a session or taking back a queued message hands nothing over.
    expect(turnEnding([user, call('t3', 'stop_session', '2881ca08', 'Stopped.'), call('t4', 'cancel_queued', '2881ca08', 'Took it back.'), answer('Stopped it.')], null, NOW)?.label).toBe('Done');
    // An orchestrator's new or continued worker chat: Delegated too.
    const created = { ...call('t5', 'create_chat', 'Fix login', 'b3c1d2e4-0000-4000-8000-000000000001'), name: 'mcp__project__create_chat' };
    expect(turnEnding([user, created, answer('Started a worker.')], null, NOW)?.handoffs).toEqual([{ id: 'b3c1d2e4-0000-4000-8000-000000000001', name: 'Fix login' }]);
  });

  it("a limit message (an ordinary answer, stop_sequence) is a limit, with its reset", () => {
    // 11:10pm in Yerevan (UTC+4), shown in the owner's own zone, with the time left.
    const resetsAt = Date.UTC(2026, 10, 17, 19, 10);
    const now = Date.UTC(2026, 10, 17, 15, 50);
    const hit: ChatItem[] = [{ ...user, at: now - 600_000 }, { ...answer("You've hit your 5-hour limit · resets 11:10pm (Asia/Yerevan)"), at: now - 60_000 }];
    expect(turnEnding(hit, null, now))
      .toEqual({ kind: 'limit', label: `Limit hit · resets ${resetClock(resetsAt, now)} · in 3h 20m`, tookMs: null, resetsAt });
    expect(countdown(resetsAt, now)).toBe('3h 20m');
    // Once it has passed: calm, ready to continue.
    expect(turnEnding(hit, null, resetsAt + 1))
      .toEqual({ kind: 'reset', label: 'Limit reset · you can continue', tookMs: null });
    expect(turnEnding([user, answer("You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at 12:04 PM.")], null, NOW)?.kind).toBe('limit');
  });

  it("the session's limit: a countdown to its reset, then Limit reset", () => {
    const limit: SessionInterruption = { kind: 'limit', reason: "You've hit your 5-hour limit · resets 9pm", at: NOW - 60_000, resetsAt: new Date(2026, 10, 17, 21, 0).getTime() };
    expect(turnEnding([user, answer(limit.reason)], limit, NOW))
      .toEqual({ kind: 'limit', label: 'Limit hit · resets 21:00 · in 1h 10m', tookMs: null, resetsAt: limit.resetsAt });
    expect(turnEnding([user, answer(limit.reason)], limit, limit.resetsAt!)).toEqual({ kind: 'reset', label: 'Limit reset · you can continue', tookMs: null });
  });

  it('an error, a manual Stop', () => {
    expect(turnEnding([user, answer("API Error: Can't reach the API server")], null, NOW)?.label).toBe('Error');
    expect(turnEnding([user, { kind: 'notice', id: 'n', at: NOW, level: 'error', text: 'Codex stopped unexpectedly' }], null, NOW)?.label).toBe('Error');
    expect(turnEnding([user, { kind: 'notice', id: 'n', at: NOW, level: 'info', text: 'Stopped' }], null, NOW)).toMatchObject({ kind: 'stopped', label: 'Stopped' });
    expect(turnEnding([user, { kind: 'user', id: 'u2', at: NOW, text: '[Request interrupted by user]', images: [] }], null, NOW)?.kind).toBe('stopped');
  });

  it("the session's interruption wins: a killed turn is Interrupted", () => {
    const tool: ChatItem = { kind: 'tool', id: 't', at: NOW, tool: 'command', name: 'Bash', target: 'npm test', status: 'running', output: null, exitCode: null, diffs: [] };
    expect(turnEnding([user, tool], { kind: 'killed', reason: 'Its process ended mid-turn', at: NOW, resetsAt: null }, NOW))
      .toEqual({ kind: 'killed', label: 'Interrupted', tookMs: null });
    expect(turnEnding([user, tool], null, NOW)).toBeNull();
  });

  it("the divider's tone and icon match the card's for each word", () => {
    expect(dividerLook('Asks you')).toEqual({ tone: ' is-asks', icon: 'question' });
    expect(dividerLook('Plan ready')).toEqual({ tone: ' is-plan', icon: 'read' });
    expect(dividerLook('Answered')).toEqual({ tone: ' is-answered', icon: 'message' });
    expect(dividerLook('Blocked')).toEqual({ tone: ' is-blocked', icon: 'alert' });
    expect(dividerLook('Unchecked')).toEqual({ tone: ' is-unchecked', icon: 'alert' });
    expect(dividerLook('Done')).toEqual({ tone: '', icon: null });
  });
});
