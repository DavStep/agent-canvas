// @vitest-environment jsdom
import { act, createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Layout } from '../../../shared/types.ts';
import { applyLayoutOp } from '../../../shared/layoutOps.ts';
import { useZoneFocus, ZoneFocus, type ZoneScope } from '../canvas/zoneFocus.ts';
import { zoneActivity } from '../canvas/zoneActivity.ts';
import { dropdownOptions } from './dropdownTestUtils.ts';
import { ZonePicker } from './ZonePicker.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const initial: Layout = {
  version: 1, assignments: {},
  zones: ['Active', 'First project', 'Other', 'Last project'].map((name, i) => ({
    id: String(i), kind: 'folder', folder: name, name, hueIndex: i, x: i * 300, y: 0, color: '#ab45cd',
  })),
};
let saved: Layout;
let publish: (layout: Layout) => void;
const commit = vi.fn<ZoneScope['editZone']>();
function Pickers() {
  const [layout, setLayout] = useState(saved);
  publish = setLayout;
  const scope = useZoneFocus(layout.zones.map(zone => ({ zone, cards: [] })), true, async op => {
    await commit(op);
    saved = applyLayoutOp(layout, op);
    setLayout(saved);
  }, zoneActivity([], layout));
  return h(ZoneFocus.Provider, { value: scope }, h(ZonePicker, { sessions: [] }), h(ZonePicker, { rail: true, sessions: [] }));
}

const get = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const dispatch = async (el: Element, event: Event) => act(async () => { el.dispatchEvent(event); });
const click = async (selector: string) => act(async () => get(selector).click());
const context = () => new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  document.documentElement.style.setProperty('--chart-2', '#00dcc1');
  localStorage.setItem('agent-canvas:focused-zone', '0');
  saved = initial;
  commit.mockReset().mockResolvedValue(undefined);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(h(Pickers)));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  localStorage.clear();
  document.documentElement.style.removeProperty('--chart-2');
  vi.unstubAllGlobals();
});

it.each(['.board-zone-picker', '.rail-filter'])('edits a filtered non-current row from %s without changing scope or order', async selector => {
  const rows = dropdownOptions(get(selector));
  await dispatch(rows[0]!, context());
  expect(get('.zone-menu')).toBeNull();
  const panel = get(selector).nextElementSibling!;
  const search = panel.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'project');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  panel.scrollTop = 80;
  const row = rows.at(-1)!;
  await dispatch(row, selector === '.rail-filter'
    ? new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }) : context());
  expect(get('.zone-menu').ariaLabel).toBe('Edit Last project zone');
  expect(get('.zone-remove')).toBeNull();
  await click('[aria-label="Teal"]');
  await click('[aria-label="Castle"]');
  await click('.zone-save');
  expect(commit).toHaveBeenCalledExactlyOnceWith({ type: 'editZone', id: '3', name: 'Last project', color: '#00dcc1', icon: 'castle' });
  expect(get('.zone-menu')).toBeNull();
  expect(row.querySelector('svg')?.dataset.icon).toBe('castle');
  expect(search.value).toBe('project');
  expect(panel.scrollTop).toBe(80);
  expect([...panel.querySelectorAll('button:not([hidden])')]).toEqual([rows[2], row]);
  expect(localStorage.getItem('agent-canvas:focused-zone')).toBe('0');
  expect(saved.zones.slice(0, 3)).toEqual(initial.zones.slice(0, 3));
  act(() => root.render(null));
  act(() => root.render(h(Pickers)));
  const other = dropdownOptions(get(selector === '.rail-filter' ? '.board-zone-picker' : '.rail-filter')).at(-1)!;
  expect(other.querySelector('svg')?.dataset.icon).toBe('castle');
  expect(other.style.color).toBe('rgb(0, 220, 193)');
  await act(async () => other.click());
  for (const trigger of document.querySelectorAll('.dropdown-trigger')) expect(trigger.textContent).toBe('Last project');
});

it('keeps Control-click and the menu key separate from selection and discards cancelled drafts', async () => {
  const row = dropdownOptions(get('.rail-filter'))[2]!;
  await dispatch(row, new MouseEvent('click', { ctrlKey: true, bubbles: true, cancelable: true }));
  expect(get('.zone-menu').ariaLabel).toBe('Edit First project zone');
  await click('[aria-label="Bolt"]');
  await click('.zone-form footer button');
  expect(get('.zone-menu')).toBeNull();
  await dispatch(row, new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true }));
  expect(get('[aria-label="Square"]:checked')).toBeTruthy();
  await dispatch(get('.zone-hex'), new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(get('.zone-menu')).toBeNull();
  expect(commit).not.toHaveBeenCalled();
  expect(localStorage.getItem('agent-canvas:focused-zone')).toBe('0');
});

it('uses a background icon update when only the color changed and keeps a failed draft open for retry', async () => {
  const row = dropdownOptions(get('.board-zone-picker'))[1]!;
  await dispatch(row, context());
  await click('[aria-label="Teal"]');
  saved = { ...initial, zones: initial.zones.map(zone => zone.id === '0' ? { ...zone, icon: 'gauge' } : zone) };
  act(() => publish(saved));
  expect(get('[aria-label="Gauge"]:checked')).toBeTruthy();
  commit.mockRejectedValueOnce(new Error('offline'));
  await click('.zone-save');
  expect(get('.zone-menu [role="alert"]')).toBeTruthy();
  await click('.zone-save');
  expect(saved.zones[0]).toMatchObject({ icon: 'gauge', color: '#00dcc1' });
  expect([...document.querySelectorAll('.dropdown-trigger .zone-mark')].map(mark => mark.getAttribute('data-icon')))
    .toEqual(['gauge', 'gauge']);
});

it.each(['.board-zone-picker', '.rail-filter'])('finds a displayed project by folder or old label in %s and keeps its id', async selector => {
  const folder = 'tonir-swatches';
  const name = 'Tonir Studio: Swatches';
  act(() => publish({ ...initial, zones: initial.zones.map(zone => zone.id === '1' ? { ...zone, name, folder, icon: 'tonir' } : zone) }));
  const rows = dropdownOptions(get(selector));
  const search = get(selector).nextElementSibling!.querySelector('input')!;
  for (const query of [folder, name, 'Tonir Studio · Swatches']) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, query);
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(rows.filter(row => !row.hidden).map(row => row.value)).toEqual(['1']);
  }
  const matches = rows.filter(row => !row.hidden);
  expect(matches[0]!.querySelector('svg[data-icon="tonir"] ellipse')).toBeTruthy();
  expect(matches[0]!.querySelector('.dropdown-value')!.textContent).toBe(name);
  await act(async () => matches[0]!.click());
  expect(localStorage.getItem('agent-canvas:focused-zone')).toBe('1');
  expect(commit).not.toHaveBeenCalled();
});
