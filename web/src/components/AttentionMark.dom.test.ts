// @vitest-environment jsdom
import { act, createElement as h, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { needsCount } from '../../../shared/attention.ts';
import type { RunView } from '../../../shared/runs.ts';
import { recordMessage, recordOpened } from '../canvas/conversations.ts';
import { Rail } from '../chat/Rail.tsx';
import { CanvasLinks } from '../links/CanvasLinks.tsx';
import { session } from '../testSession.ts';
import { Card } from './Card.tsx';
import { OrchestratorCard } from './OrchestratorCard.tsx';

vi.mock('../agent/BoardGlobe.tsx', () => ({ BoardGlobe: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const key = 'agent-canvas.conversation-order';
const prefs = () => JSON.parse(localStorage.getItem(key)!);
const mark = 'Mark as needs attention', clear = 'Clear attention mark';

it('keeps manual reminders separate from pinning, approvals, opening and live state on both surfaces', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const board = { current: host };
  const open = vi.fn((id: string) => recordOpened(id, 10));
  const idle = session({ id: 'Checkout' });
  const approval = session({ id: 'Approval', state: 'needs_you', need: 'permission' });
  const question = session({ id: 'Question', state: 'needs_you', need: 'question' });
  function render(chat = idle) {
    const sessions = [chat, approval, question];
    act(() => root.render(h(Fragment, null,
      h(Rail, { sessions, layout: { version: 1, zones: [], assignments: {} }, currentId: '', now: 0, onOpen: open, onNewSession() {} }),
      ...sessions.map(s => h(Card, { key: s.id, session: s, selected: false, now: 0, onSelect: open })),
      h(CanvasLinks, { board, sessions, runs: [], onArchive() {}, scale: () => 1 }),
    )));
    expect(needsCount(sessions)).toBe(2);
    expect(card(approval.id).textContent).toContain('Approval requested');
  }
  const card = (id: string) => host.querySelector<HTMLElement>(`[data-card-id="${id}"]`)!;
  const row = (id: string) => host.querySelector<HTMLButtonElement>(`.rail-row[title="${id}"]`)!;
  const click = (el: HTMLElement) => act(() => el.click());
  const press = (key: string, shiftKey = false) => act(() => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
  });
  function pick(el: HTMLElement, label: string, keyboard = false) {
    act(() => el.focus());
    if (keyboard) press('F10', true);
    else act(() => { el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
    const items = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    const action = items.find(item => item.textContent === label)!;
    expect(action).toBeDefined();
    if (keyboard) {
      // JSDOM doesn't show the native popover. Expose and focus its first item.
      document.querySelector('.card-menu')!.removeAttribute('popover');
      act(() => items[0]!.focus());
      for (let i = 0; i < items.indexOf(action); i++) press('ArrowDown');
      // A native popover can finish opening after the first keyboard input.
      act(() => { document.querySelector('.card-menu')!.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open' })); });
      expect(document.activeElement).toBe(action);
    }
    click(action);
  }
  try {
    render();
    const filter = host.querySelector<HTMLButtonElement>('.rail-mark-filter')!;
    pick(row(idle.id), 'Pin chat');
    pick(card(idle.id), mark, true);
    expect(document.activeElement).toBe(card(idle.id));
    pick(row(approval.id), mark);
    expect(open).not.toHaveBeenCalled();
    expect(filter.textContent).toBe('2');
    expect(row(question.id).querySelector('.attention-mark')).toBeNull();
    click(row(idle.id));
    expect(open).toHaveBeenCalledTimes(1);
    act(() => recordMessage(idle.id, 20));
    for (const chat of [{ ...idle, state: 'working' as const }, session({ id: idle.id, state: 'needs_you', need: 'reply' }), idle]) {
      render(chat);
      for (const el of [row(idle.id), card(idle.id)]) {
        expect(el.querySelector('[aria-label="Pinned"]')).toBeTruthy();
        expect(el.querySelector('[aria-label="Marked as needs attention"]')).toBeTruthy();
      }
    }
    expect(prefs()).toMatchObject({ opened: { Checkout: 10 }, messages: { Checkout: 20 }, attentionMarks: ['Checkout', 'Approval'] });
    click(filter);
    expect(host.querySelectorAll('.rail-row')).toHaveLength(2);
    expect(host.querySelector('[aria-label="Needs you"] .n')?.textContent).toBe('1 / 2');
    pick(row(idle.id), clear, true);
    expect(document.activeElement).toBe(filter);
    expect(row(idle.id)).toBeNull();
    expect(card(idle.id).querySelector('.chat-pin')).toBeTruthy();
    expect(card(idle.id).querySelector('.attention-mark')).toBeNull();
    pick(card(approval.id), clear);
    expect(filter.getAttribute('aria-pressed')).toBe('false');
    expect(host.querySelectorAll('.rail-row')).toHaveLength(3);
    expect(prefs()).toMatchObject({ pins: ['Checkout'], attentionMarks: [] });
    expect(needsCount([idle, approval, question])).toBe(2);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it('targets the secondary orchestrator itself when its compact button sits inside the parent card', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const parent = session({ id: 'lead' });
  const other = session({ id: 'other' });
  const open = vi.fn();
  try {
    act(() => root.render(h(Fragment, null,
      h(OrchestratorCard, { ref() {}, cardId: parent.id, session: parent, selected: false, registered: true,
        now: 0, zoneName: 'Shop', hit: '', onOpen: open, onOpenStep: open,
        others: [{ id: other.id, session: other, account: 'Codex', model: 'B' }] }),
      h(CanvasLinks, { board: { current: host }, sessions: [parent], runs: [], onArchive() {}, scale: () => 1 }),
    )));
    const tab = host.querySelector<HTMLElement>('.orch-other')!;
    act(() => { tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); });
    act(() => document.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click());
    for (const event of [new MouseEvent('contextmenu', { bubbles: true }),
      new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true })]) {
      act(() => { tab.dispatchEvent(event); });
      const items = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
      const setting = event.type === 'contextmenu';
      expect(items.map(item => item.textContent)).toEqual(['Unpin chat', setting ? mark : clear]);
      act(() => items[1]!.click());
      expect(!!tab.querySelector('.attention-mark')).toBe(setting);
      expect(tab.querySelector('[aria-label="Pinned"]')).toBeTruthy();
      expect(host.querySelector('.orchestrator-card > .attention-mark')).toBeNull();
      expect(open).not.toHaveBeenCalled();
    }
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it('reads older preferences and carries a marked plan through dispatch and a fresh renderer', async () => {
  localStorage.setItem(key, JSON.stringify({ pins: ['other'], manualZones: ['z'] }));
  vi.resetModules();
  const before = await import('../canvas/conversations.ts');
  before.toggleChoice('attentionMarks', 'plan:a');
  const started = { id: 'a', startedId: 'live', target: { kind: 'new' } } as RunView;
  before.adoptStartedPlans([started]);
  vi.resetModules();
  const after = await import('../canvas/conversations.ts');
  after.recordOpened('live', 100);
  expect(prefs()).toMatchObject({ attentionMarks: ['live'], pins: ['other'], manualZones: ['z'] });
  after.toggleChoice('attentionMarks', 'live');
  after.adoptStartedPlans([started]);
  expect(prefs().attentionMarks).toEqual([]);
});
