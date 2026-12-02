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
  document.body.append(host);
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
    const rows = host.querySelectorAll<HTMLButtonElement>('.rail-group[aria-label="Needs you"] .rail-row');
    expect(rows).toHaveLength(3);
    expect(host.querySelector('.chat-pin, .rail-pin, button.chat-pin')).toBeNull();
    const context = (row: Element) => act(() => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
    const action = () => document.querySelector<HTMLButtonElement>('[role="menuitem"]');
    for (const command of commands) {
      expect(host.querySelector(`[data-card-id="${command.id}"]`)?.getAttribute('data-chat-kind')).toBe('infra');
      context(host.querySelector(`.rail-row[title="${command.name}"]`)!);
      expect(action()).toBeNull();
    }
    context(rows[1]!);
    expect(action()?.textContent).toBe('Pin chat');
    act(() => action()!.click());
    expect(host.querySelector('[data-card-id="First approval"] .chat-pin')).toBeNull();
    expect(host.querySelector('[data-card-id="Second approval"] .chat-pin .dg-pin')).toBeTruthy();
    expect(rows[0]!.querySelector('.rail-pin')).toBeNull();
    expect(rows[1]!.querySelector('.rail-pin')?.getAttribute('aria-label')).toBe('Pinned');
    act(() => {
      rows[1]!.focus();
      rows[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }));
    });
    expect(action()?.textContent).toBe('Unpin chat');
    act(() => action()!.click());
    expect(host.querySelector('.rail-pin, .chat-pin')).toBeNull();
    expect(document.activeElement).toBe(rows[1]);
    expect(open).not.toHaveBeenCalled();
    expect(drag).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    for (const command of commands) toggleChoice('pins', command.id);
  }
});
