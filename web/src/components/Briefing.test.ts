import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { session } from '../testSession.ts';
import { Briefing, stripOrder } from './Briefing.tsx';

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
});
