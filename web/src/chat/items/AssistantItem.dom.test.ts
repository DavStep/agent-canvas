// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { AssistantItem } from './AssistantItem.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
afterEach(() => { act(() => root.unmount()); host.remove(); });

function mount(text: string, props: { asks?: boolean; answered?: Map<number, string>; open?: Set<number> } = {}, streaming = false) {
  document.body.append(host);
  root = createRoot(host);
  const item = { id: 'answer', kind: 'assistant' as const, at: 0, text, streaming };
  act(() => root.render(createElement(AssistantItem, { item, ...props })));
}
const labels = () => [...host.querySelectorAll('.t-pq-label')].map(l => l.textContent);

it('labels questions as prose, with nothing to answer in the thread, and keeps code examples inert', () => {
  mount('Details.\n\n~~~text\n\nSuggestion: example only\n~~~\n\n**Question:** Where?\n\n- Stage\n- Chat', { asks: true });
  expect(host.querySelectorAll('button, input, textarea')).toHaveLength(0);
  expect(labels()).toEqual(['Question']);
  expect(host.querySelector('.t-pq-options')?.textContent).toBe('StageChat');
  expect(host.textContent).toContain('Suggestion: example only');
});

it('an open question points at the composer and leaves its options and suggestion to it', () => {
  mount('Question: Which color?\n\n- Red\n- Blue\n\nSuggestion: Blue\n\nQuestion: Which size?', { asks: true, open: new Set([0, 2]) });
  expect(labels()).toEqual(['Question 1 of 2 · answer below', 'Question 2 of 2 · answer below']);
  expect(host.querySelector('.t-pq-options')).toBeNull();
  expect(host.textContent).not.toContain('Blue');
});

it('an answered question shows its answer under it, a skip reading Skipped', () => {
  mount('Question: Which color?\n\nSuggestion: Blue\n\nQuestion: Which size?', { asks: true, answered: new Map([[0, 'Red'], [2, '[No preference]']]) });
  expect([...host.querySelectorAll('.t-pq-answer')].map(a => a.textContent)).toEqual(['Red', 'Skipped']);
  expect(labels()).toContain('Suggested');
});

it('a suggestion that answers no question stays labelled, without a box', () => {
  mount('Done.\n\nSuggestion: **Review** the result.', { asks: true });
  expect(host.querySelector('strong')?.textContent).toBe('Review');
  expect(labels()).toEqual(['Suggestion']);
  expect(host.querySelector('article')).toBeNull();
});

it.each([false, true])('keeps history outside a reply, or streaming, as Markdown (%s)', streaming => {
  mount('Question: Where?\n\nSuggestion: Show details.', { asks: streaming }, streaming);
  expect(labels()).toHaveLength(0);
  expect(host.textContent).toContain('Question: Where?');
});
