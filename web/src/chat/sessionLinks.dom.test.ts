// @vitest-environment jsdom
// An orchestrator's reply that lists worker chats by id: each id the canvas knows reads as that
// chat's title, a chip that opens it; an unknown id and a reply outside a chat stay as written.
// A <details> block the reply wrote folds as a disclosure instead of showing its tags.
import { act, createElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { NoteBody } from '../notes/NoteBody.tsx';
import { NoticeItem } from './items/NoticeItem.tsx';
import { Markdown, markdownToSafe } from './Markdown.tsx';
import { SessionLinksContext, splitSessionIds, type SessionLinks } from './sessionLinks.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CODEX = 'codex:01a23098-627b-7c72-b8f5-e8408218acdc';
const CLAUDE = 'f4800e19-2e87-47f0-8322-d41be75c110c';
const GONE = '090cdfa1-5f3a-47bd-a851-45659cf146e9';
const titles: Record<string, string> = { [CODEX]: 'Enemy waves and portals', [CLAUDE]: 'UI feedback and crystal flyouts' };

const opened: string[] = [];
const links: SessionLinks = {
  title: (id) => titles[id] ?? titles[`codex:${id}`] ?? null,
  open: (id) => { opened.push(id); },
};

let host: HTMLElement | null = null;
afterEach(() => { host?.remove(); host = null; opened.length = 0; });

function mount(node: ReactElement) {
  host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  act(() => root.render(node));
  return host;
}

const REPLY = [
  'Shipped the portal defense.',
  '',
  '<details><summary>Worker IDs for history and release</summary>',
  '',
  '| Worker | ID |',
  '| --- | --- |',
  `| Enemy waves | \`${CODEX}\` |`,
  `| UI feedback | \`${CLAUDE}\` |`,
  `| Shops | \`${GONE}\` |`,
  '',
  '</details>',
].join('\n');

describe('session ids in a reply', () => {
  it('shows a known id as its chat title and opens that chat when pressed', () => {
    const el = mount(createElement(SessionLinksContext.Provider, { value: links }, createElement(Markdown, { text: REPLY })));
    const chips = [...el.querySelectorAll<HTMLButtonElement>('button.md-session')];
    expect(chips.map((c) => c.textContent)).toEqual(['Enemy waves and portals', 'UI feedback and crystal flyouts']);
    act(() => { chips[0]!.click(); });
    expect(opened).toEqual([CODEX]);
    // The id no session has any more stays as code.
    expect([...el.querySelectorAll('code')].map((c) => c.textContent)).toEqual([GONE]);
  });

  it('opens the orchestrator from a process note and the worker from its delivered result', () => {
    const el = mount(createElement(SessionLinksContext.Provider, { value: links },
      createElement(NoteBody, { text: 'Inspect `' + CLAUDE + '`.' }),
      createElement(NoticeItem, { item: { kind: 'notice', id: 'result', at: 1, level: 'info', text: 'Worker finished · Verified the change.', worker: CODEX } })));
    expect(el.textContent).toContain('Verified the change.');
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('button.md-session')];
    act(() => { buttons.forEach(b => b.click()); });
    expect(opened).toEqual([CLAUDE, CODEX]);
  });

  it('finds ids in plain text, and leaves a reply outside a chat untouched', () => {
    const text = `Handed to ${CLAUDE}, and ${CODEX.slice(6)} picks up after.`;
    const inChat = mount(createElement(SessionLinksContext.Provider, { value: links }, createElement(Markdown, { text })));
    expect([...inChat.querySelectorAll('button.md-session')].map((c) => c.textContent)).toEqual(['UI feedback and crystal flyouts', 'Enemy waves and portals']);
    host?.remove();
    const bare = mount(createElement(Markdown, { text }));
    expect(bare.querySelector('button')).toBeNull();
    expect(bare.textContent).toBe(text);
  });

  it('splits text around ids, not inside longer words', () => {
    expect(splitSessionIds(`a ${CLAUDE}.`)).toEqual(['a ', CLAUDE, '.']);
    expect(splitSessionIds(`x${CLAUDE}`)).toEqual([`x${CLAUDE}`]);
  });
});

describe('<details> in a reply', () => {
  it('folds its content under the summary, with no tags left as text', () => {
    const el = mount(createElement(Markdown, { text: REPLY }));
    const details = el.querySelector('details.md-details')!;
    expect(details.hasAttribute('open')).toBe(false);
    expect(details.querySelector('summary')!.textContent).toBe('Worker IDs for history and release');
    expect(details.querySelector('table')).not.toBeNull();
    expect(el.textContent).not.toContain('</summary>');
    expect(el.textContent).not.toContain('details>');
    expect(el.querySelector('p')!.textContent).toBe('Shipped the portal defense.');
  });

  it('reads a summary on its own line, nested sections, open, and a missing close', () => {
    const blocks = markdownToSafe([
      '<details open>',
      '<summary><b>Outer</b></summary>',
      'Before.',
      '<details><summary>Inner</summary>',
      'Deep.',
      '</details>',
      'After.',
      '</details>',
      'Outside.',
    ].join('\n'));
    expect(blocks.map((b) => b.type)).toEqual(['details', 'para']);
    const outer = blocks[0] as Extract<typeof blocks[number], { type: 'details' }>;
    expect(outer.open).toBe(true);
    expect(outer.summary).toEqual([{ type: 'text', text: 'Outer' }]);
    expect(outer.children.map((b) => b.type)).toEqual(['para', 'details', 'para']);
    const unclosed = markdownToSafe('<details>\nAll of it.');
    expect(unclosed).toHaveLength(1);
    expect((unclosed[0] as { summary: unknown }).summary).toEqual([{ type: 'text', text: 'Details' }]);
  });
});
