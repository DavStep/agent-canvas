import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { session } from '../testSession.ts';
import type { SessionView } from '../../../shared/types.ts';
import { NeedsChip, waitingOrder, waitingState } from './NeedsYou.tsx';

const render = (sessions: SessionView[]) => renderToStaticMarkup(createElement(NeedsChip, { sessions, now: 0, onOpen: () => {} }));
const chip = (html: string) => /<(?:button|span)[^>]*data-testid="needs-chip"[^>]*>.*?<\/(?:button|span)>/.exec(html)![0];

const ask = session({ id: 'a', name: 'Fix the login', state: 'needs_you', need: 'question' });
const busy = session({ id: 'b', name: 'Tidy the docs', state: 'working', rawStatus: 'busy' });
const plain = session({ id: 'p', name: 'Ship it', state: 'needs_you', need: 'reply', lastPrompt: 'Ship the fix', lastAnswer: 'Shipped; tests pass.' });
const plain2 = session({ id: 'p2', name: 'Bump deps', state: 'needs_you', need: 'reply', lastPrompt: 'Bump the deps', lastAnswer: 'Bumped, all green.' });
const asks = session({ id: 'q', name: 'Pick a cache', state: 'needs_you', need: 'reply', lastPrompt: 'Add caching', lastAnswer: 'Ready. Should I cache per user or per org?' });

describe('the top bar\'s "need you" chip', () => {
  it('lists each waiting session with why it waits, and nothing that is only working', () => {
    const html = render([ask, busy]);
    expect(chip(html)).toContain('1 needs you');
    expect(chip(html)).toContain('needs-dot');
    expect(html).toContain('Question');
    expect(html).toContain('Fix the login');
    expect(html).not.toContain('Tidy the docs');
    expect(html).toContain('popover="auto"');
  });

  it('reads a quiet "all clear", no dot and no list, when nothing waits', () => {
    const html = render([busy]);
    expect(html).toContain('all clear');
    expect(html).not.toContain('needs-dot');
    expect(html).not.toContain('popover');
    expect(waitingState([busy])).toBeNull();
  });

  it('puts requests first, then answered questions, then finished work', () => {
    const list = [
      session({ id: 'done', state: 'needs_you', need: 'reply', lastPrompt: 'Fix the bug', stateSince: 1 }),
      session({ id: 'answered', state: 'needs_you', need: 'reply', lastPrompt: 'Why does the build fail?', stateSince: 2 }),
      session({ id: 'ask', state: 'needs_you', need: 'question', stateSince: 3 }),
    ];
    expect(waitingOrder(list).map((s) => s.id)).toEqual(['ask', 'answered', 'done']);
  });

  it('says "need you" only when something does: finished work alone reads "done", in green, with a tick and no dot', () => {
    const doneOnly = render([plain, plain2]);
    expect(chip(doneOnly)).toContain('is-done');
    expect(chip(doneOnly)).toContain('2 done');
    expect(chip(doneOnly)).not.toMatch(/needs? you/);
    expect(chip(doneOnly)).not.toContain('needs-dot');
    // Finished work alone is listed outright, no line to fold it behind.
    expect(doneOnly).toContain('Ship it');
    expect(doneOnly).not.toContain('needs-done-line');
    expect(waitingState([plain, plain2])).toBe('done');

    // A finished turn that asks the owner something is a real need-you item.
    const needsOnly = render([asks]);
    expect(chip(needsOnly)).toContain('1 needs you');
    expect(needsOnly).not.toContain('needs-done-line');
    expect(waitingState([asks])).toBe('needs');

    // Both: the chip counts what needs the owner; the done ones fold behind "✓ 1 done" at the bottom.
    const both = render([plain, asks]);
    expect(chip(both)).toContain('1 needs you');
    expect(chip(both)).toContain('aria-label="1 needs you, 1 done: show what waits"');
    expect(both).toMatch(/class="needs-done-line"[^>]*>.*1 done/);
    expect(both).toContain('Pick a cache');
    expect(both).not.toContain('Ship it');
  });
});
