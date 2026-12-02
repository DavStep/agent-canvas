// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Card } from './Card.tsx';
import { chatPins, toggleChoice, useConversations } from '../canvas/conversations.ts';
import { Rail } from '../chat/Rail.tsx';
import { session } from '../testSession.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('toggles only the chosen approval and its rail row without opening or dragging the chat', () => {
  const approvals = ['First approval', 'Second approval'].map(id => session({ id, state: 'needs_you', need: 'permission' }));
  const commands = [
    session({ id: 'legacy-test-command', name: 'Run tests' }),
    session({ id: 'legacy-update-command', name: 'Update', state: 'needs_you', need: 'permission' }),
  ];
  const sessions = [...approvals, ...commands];
  const host = document.createElement('div');
  const root = createRoot(host);
  const open = vi.fn(), drag = vi.fn();
  function SessionRail() {
    const pins = chatPins(useConversations(), sessions, new Set(), new Map());
    return h(Rail, { pins, sessions, layout: { version: 1, zones: [], assignments: {} }, currentId: '', now: 0, onOpen: open, onNewSession() {} });
  }
  for (const command of commands) toggleChoice('pins', command.id);
  try {
    act(() => root.render([
      h(SessionRail, { key: 'rail' }),
      ...sessions.map(s => h(Card, { key: s.id, session: s, selected: false, now: 0, onSelect: open, onPointerDown: drag })),
    ]));
    const [first, second] = host.querySelectorAll<HTMLButtonElement>('.chat-pin');
    const rows = host.querySelectorAll('.rail-group[aria-label="Needs you"] .rail-row');
    expect(rows).toHaveLength(3);
    for (const command of commands) {
      expect(host.querySelector(`[data-card-id="${command.id}"]`)?.getAttribute('data-chat-kind')).toBe('infra');
      expect(host.querySelector(`[data-card-id="${command.id}"] .chat-pin`)).toBeNull();
    }
    expect(host.querySelector('.rail-pin')).toBeNull();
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
    for (const command of commands) toggleChoice('pins', command.id);
  }
});
