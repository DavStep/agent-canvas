import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HandoffChips } from './HandoffChips.tsx';

describe('HandoffChips: where a delegated turn sent its work', () => {
  it('a chip per session that opens it; a gone or not-yet-started one shows its name, unpressable', () => {
    const titles: Record<string, string> = { a: 'One-row top bar and planet chat morph' };
    const html = renderToStaticMarkup(createElement(HandoffChips, {
      handoffs: [{ id: 'a', name: 'Old name' }, { id: 'gone', name: 'Fix login' }, { id: null, name: 'Project orchestrator' }],
      title: (id: string) => titles[id] ?? null, onOpen: () => {},
    }));
    expect(html).toContain('<button type="button" class="t-handoff" title="Open One-row top bar and planet chat morph">');
    expect(html).toContain('<span class="t-handoff is-gone" title="Fix login is no longer on the canvas">');
    expect(html).toContain('<span class="t-handoff is-gone" title="Project orchestrator: not started yet">');
    expect(html.match(/<button/g)).toHaveLength(1);
  });
});
