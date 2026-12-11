import { describe, expect, it } from 'vitest';
import { sortCards } from './order.ts';
import { session } from './testSession.ts';

describe('sortCards', () => {
  it('puts needs-you first (blocked, question, done), then working, idle, unknown', () => {
    const input = [
      session({ id: 'unknown', state: 'unknown' }),
      session({ id: 'idle', state: 'idle' }),
      session({ id: 'reply', state: 'needs_you', need: 'reply' }),
      session({ id: 'working', state: 'working' }),
      session({ id: 'question', state: 'needs_you', need: 'question' }),
      session({ id: 'permission', state: 'needs_you', need: 'permission' }),
    ];
    expect(sortCards(input).map((s) => s.id)).toEqual(['permission', 'question', 'reply', 'working', 'idle', 'unknown']);
  });

  it('puts the most recent first within a state (latest state change, then latest start) and does not mutate its input', () => {
    const input = [
      session({ id: 'old', state: 'idle', stateSince: 100, startedAt: 50 }),
      session({ id: 'new', state: 'idle', stateSince: 300, startedAt: 10 }),
      session({ id: 'tieOlder', state: 'idle', stateSince: 200, startedAt: 20 }),
      session({ id: 'tieNewer', state: 'idle', stateSince: 200, startedAt: 40 }),
    ];
    expect(sortCards(input).map((s) => s.id)).toEqual(['new', 'tieNewer', 'tieOlder', 'old']);
    expect(input.map((s) => s.id)).toEqual(['old', 'new', 'tieOlder', 'tieNewer']);
  });

  it('ranks blocked requests, then answered questions, then finished work', () => {
    const input = [
      session({ id: 'done', state: 'needs_you', need: 'reply', lastPrompt: 'Fix the bug', stateSince: 300 }),
      session({ id: 'answered', state: 'needs_you', need: 'reply', lastPrompt: 'Why does the build fail?', stateSince: 200 }),
      session({ id: 'terminal', state: 'needs_you', need: 'terminal', stateSince: 100 }),
    ];
    expect(sortCards(input).map((s) => s.id)).toEqual(['terminal', 'answered', 'done']);
  });

  it('follows the card: blocked, questions, answered, done (a stopped chat too), working, idle', () => {
    const input = [
      session({ id: 'idle', state: 'idle', stateSince: 900 }),
      session({ id: 'working', state: 'working', stateSince: 800 }),
      session({ id: 'stopped', state: 'idle', stopped: true, stateSince: 700 }),
      session({ id: 'done', state: 'needs_you', need: 'reply', lastPrompt: 'Fix the bug', stateSince: 600 }),
      session({ id: 'answered', state: 'needs_you', need: 'reply', lastPrompt: 'Why does the build fail?', stateSince: 500 }),
      session({ id: 'asks', state: 'needs_you', need: 'reply', lastPrompt: 'Fix it', lastAnswer: 'Should I also update the docs?', stateSince: 400 }),
      session({ id: 'question', state: 'needs_you', need: 'question', stateSince: 300 }),
      session({ id: 'interrupted', state: 'needs_you', need: 'interrupted', stateSince: 200 }),
      session({ id: 'permission', state: 'needs_you', need: 'permission', stateSince: 100 }),
    ];
    expect(sortCards(input).map((s) => s.id)).toEqual(
      ['interrupted', 'permission', 'asks', 'question', 'answered', 'stopped', 'done', 'working', 'idle']);
  });

  it('puts pinned chats first, then the one last interacted with first within a state', () => {
    const input = [
      session({ id: 'a', state: 'idle', stateSince: 900 }),
      session({ id: 'b', state: 'idle', stateSince: 100, lastPromptAt: 500 }),
      session({ id: 'c', state: 'idle', stateSince: 100 }),
      session({ id: 'pinned', state: 'idle', stateSince: 0 }),
    ];
    expect(sortCards(input, ['pinned'], { opened: { c: 600 } }).map((s) => s.id)).toEqual(['pinned', 'c', 'b', 'a']);
  });
});
