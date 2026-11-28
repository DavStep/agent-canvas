import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { session } from '../testSession.ts';
import { Briefing, stripOrder, stripState } from './Briefing.tsx';

const sessions = [
  session({ id: 'a', name: 'Fix the login', state: 'needs_you', need: 'question' }),
  session({ id: 'b', name: 'Tidy the docs', state: 'working', rawStatus: 'busy' }),
];
const render = (connected: boolean) =>
  renderToStaticMarkup(createElement(Briefing, { sessions, now: 0, onSelect: () => {}, connected }));

describe('Briefing', () => {
  it('shows the reason and a button per waiting session while connected', () => {
    const html = render(true);
    expect(html).toContain('Question');
    expect(html).toContain('Fix the login');
    expect(html).not.toContain('Tidy the docs');
    expect(html).toContain('class="brief-tag"');
  });

  it('shows "Reconnecting…" in place of the sentence and the chips while disconnected', () => {
    const html = render(false);
    expect(html).toContain('>Reconnecting…</p>');
    expect(html).not.toContain('waiting on you');
    expect(html).not.toContain('brief-tag');
  });

  it('shows the amber spark only while a request waits, not for finished work', () => {
    const html = (list: typeof sessions) => renderToStaticMarkup(createElement(Briefing, { sessions: list, now: 0, onSelect: () => {}, connected: true }));
    expect(html(sessions)).toContain('class="spark"');
    const finished = [session({ id: 'd', name: 'Ship it', state: 'needs_you', need: 'reply', lastPrompt: 'Ship the fix' })];
    expect(html(finished)).not.toContain('class="spark"');
    expect(html([])).not.toContain('class="spark"');
  });

  it('puts requests first, then answered questions, then finished work', () => {
    const list = [
      session({ id: 'done', state: 'needs_you', need: 'reply', lastPrompt: 'Fix the bug', stateSince: 1 }),
      session({ id: 'answered', state: 'needs_you', need: 'reply', lastPrompt: 'Why does the build fail?', stateSince: 2 }),
      session({ id: 'ask', state: 'needs_you', need: 'question', stateSince: 3 }),
    ];
    expect(stripOrder(list).map((s) => s.id)).toEqual(['ask', 'answered', 'done']);
  });

  it('says "Needs you" only when something does: finished work alone reads "Done", without the spark', () => {
    const render = (list: typeof sessions) => renderToStaticMarkup(createElement(Briefing, { sessions: list, now: 0, onSelect: () => {}, connected: true }));
    const heading = (html: string) => /<h2[^>]*>.*?<\/h2>/.exec(html)![0];
    const plain = session({ id: 'p', name: 'Ship it', state: 'needs_you', need: 'reply', lastPrompt: 'Ship the fix', lastAnswer: 'Shipped; tests pass.' });
    const plain2 = session({ id: 'p2', name: 'Bump deps', state: 'needs_you', need: 'reply', lastPrompt: 'Bump the deps', lastAnswer: 'Bumped, all green.' });
    const asks = session({ id: 'q', name: 'Pick a cache', state: 'needs_you', need: 'reply', lastPrompt: 'Add caching', lastAnswer: 'Ready. Should I cache per user or per org?' });

    // Only done items: "Done" with its count, in the done colour, no spark, nothing amber.
    const doneOnly = heading(render([plain, plain2]));
    expect(doneOnly).toContain('class="is-done"');
    expect(doneOnly).toContain('Done');
    expect(doneOnly).not.toContain('Needs you');
    expect(doneOnly).not.toContain('class="spark"');
    expect(doneOnly).toContain('<span class="brief-done" title="2 finished, nothing to check">2</span>');
    expect(stripState([plain, plain2])).toBe('done');

    // A finished turn that asks the owner something is a real needs-you item.
    const needsOnly = heading(render([asks]));
    expect(needsOnly).toContain('Needs you');
    expect(needsOnly).toContain('class="spark"');
    expect(needsOnly).not.toContain('brief-done');
    expect(stripState([asks])).toBe('needs');

    // Both: "Needs you" with its count, and the done ones in a chip of their own.
    const both = heading(render([plain, asks]));
    expect(both).toContain('Needs you');
    expect(both).toContain('title="1 waiting on you">1</span>');
    expect(both).toContain('>1 done</span>');
    expect(stripState([])).toBeNull();
  });

  it('a turn that made something to see reads "To look at" in purple and names what to look at', () => {
    const render = (list: typeof sessions) => renderToStaticMarkup(createElement(Briefing, { sessions: list, now: 0, onSelect: () => {}, connected: true }));
    const heading = (html: string) => /<h2[^>]*>.*?<\/h2>/.exec(html)![0];
    const shots = session({ id: 's', name: 'Ring screenshots', state: 'needs_you', need: 'reply', lastPrompt: 'Verify the ring',
      lastAnswer: 'The ring clears the ball now.', look: [1, 2, 3].map((n) => ({ kind: 'image' as const, path: `/tmp/verify-ring2/after/shot-${n}.png` })) });
    const plain = session({ id: 'p', name: 'Ship it', state: 'needs_you', need: 'reply', lastPrompt: 'Ship the fix', lastAnswer: 'Shipped; tests pass.' });
    const asks = session({ id: 'q', name: 'Pick a cache', state: 'needs_you', need: 'reply', lastPrompt: 'Add caching', lastAnswer: 'Ready. Should I cache per user or per org?' });

    const lookOnly = render([shots, plain]);
    expect(stripState([shots, plain])).toBe('look');
    expect(heading(lookOnly)).toContain('class="is-look"');
    expect(heading(lookOnly)).toContain('To look at');
    expect(heading(lookOnly)).not.toContain('class="spark"');
    expect(lookOnly).toContain('class="brief-tag is-look"');
    // The chip says what to look at, not the answer's first words.
    expect(lookOnly).toContain('3 screenshots in /tmp/verify-ring2/after');
    expect(lookOnly).not.toContain('The ring clears the ball');
    // With a real request: "Needs you", and the look item in a purple chip of its own.
    const withNeeds = heading(render([shots, asks]));
    expect(withNeeds).toContain('Needs you');
    expect(withNeeds).toContain('>1 to look at</span>');
    expect(stripOrder([plain, shots, asks]).map((s) => s.id)).toEqual(['q', 's', 'p']);
  });
});
