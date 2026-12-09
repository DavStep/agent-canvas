import { describe, expect, it } from 'vitest';
import type { ChatItem } from '../../../shared/chat.ts';
import { proseReply, questionFlow, SKIPPED, suggestedOption } from './questionFlow.ts';
import { splitReply, threadReplies } from './replyParts.ts';

const answer = (id: string, text: string): ChatItem => ({ kind: 'assistant', id, at: 1, text, streaming: false, final: true });
const user = (id: string, text: string): ChatItem => ({ kind: 'user', id, at: 2, text, images: [] });
const ask = answer('a', 'Some context.\n\nQuestion: Which color?\n\n- Red\n- Blue\n\nSuggestion: Blue\n\nQuestion: Which size?\n\nSuggestion: Ship it after.');

describe('questionFlow', () => {
  it("asks an answer's open questions together, each with the suggestion right after it", () => {
    const flow = questionFlow([user('u', 'Go'), ask], true, true)!;
    expect(flow.request).toBeUndefined();
    expect(flow.questions.map(q => [q.text, q.options.map(o => o.label), q.suggestion])).toEqual([
      ['Which color?', ['Red', 'Blue'], 'Blue'],
      ['Which size?', [], 'Ship it after.'],
    ]);
    expect(questionFlow([user('u', 'Go'), ask], false, true)).toBeNull();
    expect(questionFlow([user('u', 'Go'), ask], true, false)).toBeNull();
  });

  it('answers them in one message that settles every question', () => {
    const flow = questionFlow([ask], true, true)!;
    const text = proseReply(flow, { [flow.questions[0]!.id]: 'Red', [flow.questions[1]!.id]: SKIPPED });
    expect(text).toBe('Which color?\n\nRed\n\nWhich size?\n\n' + SKIPPED);
    const items = [ask, user('r', text)];
    const replies = threadReplies(items, true);
    expect(replies.answered.get('a')).toEqual(new Map([[1, 'Red'], [3, SKIPPED]]));
    expect(replies.replies.get('r')).toBe('Red\n\n' + SKIPPED);
    expect(questionFlow(items, true, true)).toBeNull();
  });

  it('keeps a multi-paragraph answer whole', () => {
    const choices = [{ item: 'a', part: 0, question: 'One?', options: [] }, { item: 'a', part: 1, question: 'Two?', options: [] }];
    expect(splitReply('One?\n\nFirst.\n\nStill first.\n\nTwo?\n\nSecond.', choices)!.map(r => r.answer)).toEqual(['First.\n\nStill first.', 'Second.']);
    expect(splitReply('Something else', choices)).toBeNull();
  });

  it("prefers the provider's own pending request, without the questions it already has answers for", () => {
    const request: ChatItem = { kind: 'question', id: 'q', at: 3, status: 'pending', replyAsMessage: true, answers: { one: 'x' },
      questions: [{ id: 'one', header: '', text: 'One?', options: [], multiSelect: false, allowOther: true },
        { id: 'two', header: '', text: 'Two?', options: [], multiSelect: false, allowOther: true }] };
    const flow = questionFlow([ask, request], true, true)!;
    expect(flow.request).toBe(request);
    expect(flow.questions.map(q => q.id)).toEqual(['two']);
    expect(flow.key).toBe('q');
  });

  it('finds the one option a Suggestion names', () => {
    const options = ['Small', 'Large', 'Large and tall'];
    expect(suggestedOption(['Small', 'Large'], 'Large')).toBe('Large');
    expect(suggestedOption(['Small', 'Large'], '**Large**, because it fits the grid.')).toBe('Large');
    expect(suggestedOption(['Small', 'Large'], "I'd go with small.")).toBe('Small');
    expect(suggestedOption(options, 'Large and tall')).toBe('Large and tall');
    expect(suggestedOption(['Small', 'Large'], 'Go with Large instead of Small')).toBe('Large');
    expect(suggestedOption(['Small', 'Large'], 'Keep it as it is')).toBeNull();
    expect(suggestedOption(['Small', 'Smaller'], 'Small')).toBe('Small');
    expect(suggestedOption(options, 'Large and tall, for the wide view')).toBe('Large and tall');
    expect(suggestedOption(['Small'], undefined)).toBeNull();
  });
});
