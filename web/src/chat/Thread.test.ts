import { describe, expect, it } from 'vitest';
import type { ChatItem } from '../../../shared/chat.ts';
import { turnOutcomes } from '../../../shared/turnOutcomes.ts';
import { threadReplies } from './replyParts.ts';
import { foldedTurns } from './cleanTurns.ts';
import { throughPrompt, finishedTurn, FOLLOW_SLACK, followAfterScroll, followsNewest, threadBlocks, tookLabel } from './Thread.tsx';

describe('followsNewest', () => {
  const at = (fromBottom: number) => followsNewest({ scrollTop: 1000 - 400 - fromBottom, scrollHeight: 1000, clientHeight: 400 });

  it('follows at the bottom and within 80 px of it', () => {
    expect(FOLLOW_SLACK).toBe(80);
    expect(at(0)).toBe(true);
    expect(at(80)).toBe(true);
  });

  it('stops once the owner scrolls up more than 80 px', () => {
    expect(at(81)).toBe(false);
    expect(at(500)).toBe(false);
  });

  it('follows when everything fits', () => {
    expect(followsNewest({ scrollTop: 0, scrollHeight: 300, clientHeight: 400 })).toBe(true);
  });
});

describe('followAfterScroll', () => {
  // 1000 px of thread in a 400 px view: the bottom is at scrollTop 600.
  const el = (scrollTop: number) => ({ scrollTop, scrollHeight: 1000, clientHeight: 400 });

  it('stops following on any move up, even inside the slack', () => {
    expect(followAfterScroll(true, el(590), 600)).toBe(false);
    expect(followAfterScroll(true, el(560), 600)).toBe(false);
  });

  it('does not start following again while the owner stays put above the bottom', () => {
    expect(followAfterScroll(false, el(560), 560)).toBe(false);
  });

  it('follows again at the bottom, or on the way down within the slack', () => {
    expect(followAfterScroll(false, el(600), 400)).toBe(true);
    expect(followAfterScroll(false, el(540), 500)).toBe(true);
    expect(followAfterScroll(false, el(400), 300)).toBe(false);
  });

  it('keeps following when growth or a clamp leaves the owner at the bottom', () => {
    expect(followAfterScroll(true, el(600), 650)).toBe(true);
  });
});

describe('finishedTurn', () => {
  const user: ChatItem = { kind: 'user', id: 'u', at: 1000, text: 'Go', images: [] };
  const answer: ChatItem = { kind: 'assistant', id: 'a', at: 126_000, text: 'Done', streaming: false };

  it('marks a thread that ends on a complete answer, timed from its prompt', () => {
    expect(finishedTurn([user, answer])).toEqual({ tookMs: 125_000 });
    expect(finishedTurn([answer])).toEqual({ tookMs: null });
  });

  it('marks nothing while the answer streams, or when the thread ends on anything else', () => {
    expect(finishedTurn([user, { ...answer, streaming: true }])).toBeNull();
    expect(finishedTurn([answer, user])).toBeNull();
    expect(finishedTurn([])).toBeNull();
  });

  it('words the time a turn took', () => {
    expect([tookLabel(42_000), tookLabel(125_000), tookLabel(4_320_000)]).toEqual(['42s', '2m 05s', '1h 12m']);
  });
});

describe('threadBlocks', () => {
  const day = new Date(2026, 10, 23, 17, 56).getTime();
  const user: ChatItem = { kind: 'user', id: 'u', at: day, text: 'Go', images: [] };
  const answer: ChatItem = { kind: 'assistant', id: 'a', at: day + 60_000, text: 'Done', streaming: false };
  const read: ChatItem = { kind: 'tool', id: 't1', at: day + 61_000, tool: 'read', name: 'Read', target: 'a', status: 'done', output: null, exitCode: null, diffs: [] };
  const bash: ChatItem = { kind: 'tool', id: 't2', at: day + 62_000, tool: 'command', name: 'Bash', target: 'ls', status: 'waiting', output: null, exitCode: null, diffs: [] };
  const ask: ChatItem = { kind: 'approval', id: 'p', at: day + 62_000, toolItemId: 't2', title: 'Allow?', detail: 'ls', alwaysLabel: null, status: 'pending' };

  it('starts with the day, puts the speaker before the reply, and groups tool rows', () => {
    const blocks = threadBlocks([user, answer, read], day + 120_000);
    expect(blocks.map((b) => b.type)).toEqual(['day', 'item', 'who', 'item', 'tools']);
  });

  it('folds completed commentary and tool calls while keeping the answer and failures visible', () => {
    const commentary = { ...answer, id: 'progress', commentary: true };
    const blocks = threadBlocks([user, commentary, read, answer], day);
    expect(blocks.map(b => b.type)).toEqual(['day', 'item', 'who', 'work', 'item']);
    expect(threadBlocks([user, commentary, { ...read, status: 'failed' }, answer], day).some(b => b.type === 'work')).toBe(false);
  });

  it('moves the tool a pending approval is about into the approval card', () => {
    const blocks = threadBlocks([user, read, bash, ask], day + 120_000);
    const tools = blocks.find((b) => b.type === 'tools');
    expect(tools?.type === 'tools' && tools.items.map((t) => t.id)).toEqual(['t1']);
    const card = blocks.find((b) => b.type === 'approval');
    expect(card?.type === 'approval' && card.tool?.id).toBe('t2');
  });

  it('leaves the tool in the log once the approval is answered', () => {
    const blocks = threadBlocks([user, read, { ...bash, status: 'done' }, { ...ask, status: 'allowed' }], day + 120_000);
    const tools = blocks.find((b) => b.type === 'tools');
    expect(tools?.type === 'tools' && tools.items.map((t) => t.id)).toEqual(['t1', 't2']);
  });
});

describe('throughPrompt', () => {
  const user = (text: string): ChatItem => ({ kind: 'user', id: 'u', text, images: [], at: 1 });
  const answer = (text: string): ChatItem => ({ kind: 'assistant', id: 'a', text, streaming: false, at: 2 });
  const items = [user('Start'), answer('Question: Which size?'), { ...user('Which size?\n\nSmall'), id: 'u2' }];
  it('reuses analysis only for identical history through the last prompt', () => {
    const prefix = throughPrompt([...items, answer('Hi')], []);
    expect(prefix).toEqual(items);
    expect(throughPrompt([...items, answer('Hi!')], prefix)).toBe(prefix);
    expect(throughPrompt([answer('Earlier'), ...items], prefix)).not.toBe(prefix);
    expect(throughPrompt(items.with(1, answer('Question: Which color?')), prefix)).not.toBe(prefix);
    expect(throughPrompt([answer('Partial turn')], prefix)).toEqual([]);
    expect(throughPrompt([], prefix)).toEqual([]);
  });

  it('keeps outcomes, folds and quoted replies identical during a turn and after a manual stop', () => {
    for (const tail of [[answer('Working')], [answer('Working'), user('[Request interrupted by user]'), answer('Stopped')]]) {
      const all = [...items, ...tail];
      const prefix = throughPrompt(all, []);
      expect(threadReplies(prefix, false)).toEqual(threadReplies(all, false));
      expect(foldedTurns(prefix, false)).toEqual(foldedTurns(all, false));
      expect(turnOutcomes(prefix, false)).toEqual(turnOutcomes(all, false));
    }
  });
});
