// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import type { Block } from '../../../../shared/widgets/schema.ts';
import { WidgetDataProvider, type WidgetData } from '../data.tsx';
import { FIXTURE_LAYOUT, FIXTURE_NOW, FIXTURE_SNAPSHOT, fixtureUsage } from '../fixtures.ts';
import { ChartBlock, niceMax } from './chart.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
type Chart = Extract<Block, { type: 'chart' }>;
const data: WidgetData = { snapshot: FIXTURE_SNAPSHOT, layout: FIXTURE_LAYOUT, now: FIXTURE_NOW, ask: () => {}, usageFor: fixtureUsage };
const draw = (block: Chart) => renderToStaticMarkup(h(WidgetDataProvider, { value: data }, h(ChartBlock, { block, animate: false })));

describe('niceMax', () => {
  it.each([[37, 40], [0.3, 0.3], [0, 1], [101, 120], [9, 10], [3_400_000, 4_000_000]])('%s → %s', (n, out) => {
    expect(niceMax(n)).toBeCloseTo(out);
  });
});

describe('ChartBlock', () => {
  it('a line chart with one point draws its dot and no NaN', () => {
    const out = draw({ type: 'chart', kind: 'line', categories: ['Mon'], series: [{ label: 'a', values: [5] }] });
    expect(out).toContain('<circle');
    expect(out).not.toContain('NaN');
  });
  it('no data draws the ghost grid and one line', () => {
    const out = draw({ type: 'chart', kind: 'line', categories: [], series: [{ label: 'a', values: [] }] });
    expect(out).toContain('wk-empty is-chart');
    expect(out).toContain('No data yet.');
  });
  it('series take the kit colours: blue first, then teal', () => {
    const out = draw({ type: 'chart', kind: 'line', categories: ['a', 'b'], series: [{ label: 'x', values: [1, 2] }, { label: 'y', values: [2, 1] }] });
    expect(out.indexOf('var(--chart-5)')).toBeGreaterThan(-1);
    expect(out.indexOf('var(--chart-2)')).toBeGreaterThan(out.indexOf('var(--chart-5)'));
    expect(out).not.toContain('var(--chart-1)');
  });
  it('a usage-bound column chart has one column per day', () => {
    const out = draw({ type: 'chart', kind: 'column', usage: '7d', unit: 'tokens' });
    expect((out.match(/class="wk-col"/g) ?? []).length).toBe(7);
  });
  it('donut parts share 100 and the total sits in the middle', () => {
    const out = draw({ type: 'chart', kind: 'donut', unit: 'sessions', items: [{ label: 'a', value: 1 }, { label: 'b', value: 3 }] });
    expect((out.match(/pathLength="100"/g) ?? []).length).toBe(2);
    expect(out).toContain('>4<');
    expect(out).toContain('75%');
  });
  it('bars draw one row each with its value', () => {
    const out = draw({ type: 'chart', kind: 'bar', items: [{ label: 'Shop', value: 24.1, display: '$24.10' }, { label: 'Docs', value: 9.4 }] });
    expect(out).toContain('$24.10');
    expect((out.match(/class="wk-bar-row"/g) ?? []).length).toBe(2);
  });
  it('uses no old class names', () => {
    for (const kind of ['line', 'column', 'bar', 'donut'] as const) {
      const out = draw({ type: 'chart', kind, categories: ['a', 'b'], series: [{ label: 'x', values: [1, 2] }], items: [{ label: 'a', value: 1 }, { label: 'b', value: 2 }] });
      expect(out).not.toMatch(/class="[^"]*agui-/);
    }
  });
  it('hovering a slot shows a tooltip with every series value', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(h(WidgetDataProvider, { value: data }, h(ChartBlock, { animate: false,
      block: { type: 'chart', kind: 'column', unit: 's', categories: ['Mon', 'Tue'], series: [{ label: 'unit', values: [41, 44] }, { label: 'e2e', values: [80, 92] }] } }))));
    const hit = host.querySelectorAll('.wk-hit')[1]!;
    await act(async () => { hit.dispatchEvent(new Event('pointerover', { bubbles: true })); });
    const tip = host.querySelector('.wk-tip')!;
    expect(tip.textContent).toContain('Tue');
    expect(tip.textContent).toContain('44 s');
    expect(tip.textContent).toContain('92 s');
    act(() => root.unmount());
  });
});
