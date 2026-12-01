// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { RunView } from '../../../shared/runs.ts';
import { session } from '../testSession.ts';
import { adoptStartedPlans } from '../canvas/conversations.ts';
import { CanvasLinks } from '../links/CanvasLinks.tsx';
import { Card } from './Card.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('opens the planned chat, remembers a menu override through dispatch, and restores automatic attention', () => {
  const rootEl = document.body.appendChild(document.createElement('div'));
  const root = createRoot(rootEl);
  const board = { current: rootEl };
  const select = vi.fn();
  const run: RunView = { id: 'build', target: { kind: 'new', title: 'Candidate', chatKind: 'infra', provider: 'codex', cwd: '/work', model: null, effort: null, mode: null },
    node: 'plan:build', folder: 'work', edges: [], mode: 'all', prompt: 'Build the app', by: 'orchestrator', handOff: false, createdAt: 0, status: 'queued', reason: 'Waiting for a free slot' };
  const planned = session({ id: 'plan:build', name: 'Candidate', chatKind: 'infra' });
  const render = (s: typeof planned, r: RunView) => act(() => root.render(createElement(Fragment, null,
    createElement(Card, { session: s, now: 0, onSelect: select, selected: false }),
    createElement(CanvasLinks, { board, runs: [r], sessions: [s], onArchive: () => {}, scale: () => 1 }),
  )));
  const card = () => rootEl.querySelector<HTMLElement>('article')!;
  function menu(label: string) {
    act(() => { card().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); });
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(b => b.textContent === label);
    expect(button).toBeDefined();
    act(() => button!.click());
  }
  try {
    render(planned, run);
    expect(card().dataset.infra).toBe('true');
    act(() => card().click());
    expect(select).toHaveBeenCalledWith(planned.id, card(), true);
    menu('Show as full chat card');
    expect(card().dataset.infra).toBeUndefined();
    const live = { ...planned, id: 'codex:live' };
    const started = { ...run, node: live.id, startedId: live.id, status: 'started' as const };
    act(() => adoptStartedPlans([started]));
    render(live, started);
    expect(card().dataset.infra).toBeUndefined();
    expect(JSON.parse(localStorage.getItem('agent-canvas.conversation-order')!).kinds).toEqual({ [live.id]: 'task' });
    menu('Use automatic presentation');
    expect(card().dataset.infra).toBe('true');
    render({ ...live, state: 'needs_you', need: 'permission' }, started);
    expect(card().dataset.infra).toBeUndefined();
    expect(card().textContent).toContain('Approval requested');
  } finally {
    act(() => root.unmount());
    rootEl.remove();
  }
});
