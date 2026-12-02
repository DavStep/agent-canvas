// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Card } from './Card.tsx';
import { Rail } from '../chat/Rail.tsx';
import { session } from '../testSession.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('toggles only the chosen approval and its rail row without opening or dragging the chat', () => {
  const approvals = ['First approval', 'Second approval'].map(id => session({ id, state: 'needs_you', need: 'permission' }));
  const host = document.createElement('div');
  const root = createRoot(host);
  const open = vi.fn(), drag = vi.fn();
  try {
    act(() => root.render([
      h(Rail, { key: 'rail', sessions: approvals, layout: { version: 1, zones: [], assignments: {} }, currentId: '', now: 0, onOpen: open, onNewSession() {} }),
      ...approvals.map(s => h(Card, { key: s.id, session: s, selected: false, now: 0, onSelect: open, onPointerDown: drag })),
    ]));
    const [first, second] = host.querySelectorAll<HTMLButtonElement>('.chat-pin');
    const rows = host.querySelectorAll('.rail-group[aria-label="Needs you"] .rail-row');
    expect(rows).toHaveLength(2);
    act(() => {
      second!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      second!.click();
    });
    expect(first!.querySelector('.dg-pin')).toBeNull();
    expect(second!.querySelector('.dg-pin')).toBeTruthy();
    expect(first!.getAttribute('aria-pressed')).toBe('false');
    expect(second!.getAttribute('aria-pressed')).toBe('true');
    expect(rows[0]!.querySelector('.rail-pin')).toBeNull();
    expect(rows[1]!.querySelector('.rail-pin')?.getAttribute('aria-label')).toBe('Pinned');
    act(() => second!.click());
    expect(host.querySelector('.rail-pin')).toBeNull();
    expect(open).not.toHaveBeenCalled();
    expect(drag).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});
