// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { parseWidget, type Block } from '../../../../shared/widgets/schema.ts';
import { WidgetDataProvider, type WidgetData } from '../data.tsx';
import { FIXTURE_LAYOUT, FIXTURE_NOW, FIXTURE_SNAPSHOT, fixtureUsage } from '../fixtures.ts';
import { ChartBlock, niceScale } from './chart.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
type Chart = Extract<Block, { type: 'chart' }>;
const data: WidgetData = { snapshot: FIXTURE_SNAPSHOT, layout: FIXTURE_LAYOUT, now: FIXTURE_NOW, ask: () => {}, usageFor: fixtureUsage };
const draw = (block: Chart) => renderToStaticMarkup(h(WidgetDataProvider, { value: data }, h(ChartBlock, { block, animate: false })));

describe('niceScale', () => {
  it.each([[50, 60, 20], [37, 40, 20], [100, 100, 50], [3_400_000, 4_000_000, 2_000_000], [0.3, 0.3, 0.1], [0, 3, 1], [7, 10, 5], [120, 150, 50]])('%s → top %s, step %s', (n, top, step) => {
    const s = niceScale(n);
    expect(s.max).toBeCloseTo(top);
    expect(s.step).toBeCloseTo(step);
    expect(s.max / s.step).toBeGreaterThanOrEqual(2);
    expect(s.max / s.step).toBeLessThanOrEqual(4);
  });
});

describe('niceScale below zero', () => {
  it('reaches down to the lowest value on the same round step', () => {
    expect(niceScale(5, -5)).toEqual({ max: 5, min: -5, step: 5 });
    expect(niceScale(0, -37).min).toBe(-40);
  });
});

describe('ChartBlock', () => {
  it('draws a negative column below the baseline, not as nothing', () => {
    const out = draw({ type: 'chart', kind: 'column', categories: ['a', 'b'], series: [{ label: 's', values: [5, -5] }] });
    const cols = [...out.matchAll(/class="wk-col[^"]*" d="([^"]+)"/g)].map((m) => m[1]!);
    expect(cols).toHaveLength(2);
    const base = Number(/class="wk-base"[^>]*y1="([\d.]+)"/.exec(out)![1]);
    const ys = (d: string) => [...d.matchAll(/[MVL]?[\d.]+,([\d.]+)|V([\d.]+)/g)].map((m) => Number(m[1] ?? m[2]));
    expect(Math.max(...ys(cols[1]!))).toBeGreaterThan(base + 10);
    const labels = [...out.matchAll(/<g class="wk-grid">.*?<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
    expect(labels).toContain('-5');
  });
  it('two items with the same label both draw, without a key clash', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const live = (block: Chart) => {
      const el = document.createElement('div');
      const r = createRoot(el);
      act(() => r.render(h(WidgetDataProvider, { value: data }, h(ChartBlock, { block, animate: false }))));
      const out = el.innerHTML;
      act(() => r.unmount());
      return out;
    };
    const bars = live({ type: 'chart', kind: 'bar', items: [{ label: 'Other', value: 1 }, { label: 'Other', value: 2 }] });
    const donut = live({ type: 'chart', kind: 'donut', items: [{ label: 'Other', value: 1 }, { label: 'Other', value: 2 }] });
    expect(bars.match(/wk-bar-row/g)).toHaveLength(2);
    expect(donut.match(/wk-donut-part/g)).toHaveLength(2);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
  it('labels its gridlines with round numbers', () => {
    const out = draw({ type: 'chart', kind: 'column', categories: ['a', 'b'], series: [{ label: 's', values: [50, 31] }] });
    const labels = [...out.matchAll(/<g class="wk-grid">.*?<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
    expect(labels).toEqual(['20', '40', '60']);
  });
  it('keeps the first column clear of the axis labels', () => {
    const out = draw({ type: 'chart', kind: 'column', categories: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], series: [{ label: 's', values: [5, 3, 4, 2, 6, 1, 3] }] });
    const firstCol = Number(/class="wk-col" d="M([\d.]+)/.exec(out)![1]);
    expect(firstCol).toBeGreaterThanOrEqual(24);
  });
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

describe('leftovers', () => {
  const mount = (block: Chart) => {
    const el = document.createElement('div');
    document.body.append(el);
    const r = createRoot(el);
    act(() => r.render(h(WidgetDataProvider, { value: data }, h(ChartBlock, { block, animate: false }))));
    return { el, r, again: (b: Chart) => act(() => r.render(h(WidgetDataProvider, { value: data }, h(ChartBlock, { block: b, animate: false })))) };
  };
  it('a chart gaining a point draws its new values at once, without tweening back from the old', () => {
    const raf = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', raf);
    const { el, r, again } = mount({ type: 'chart', kind: 'column', categories: ['a', 'b', 'c'], series: [{ label: 's', values: [1, 2, 3] }] });
    raf.mockClear();
    again({ type: 'chart', kind: 'column', categories: ['a', 'b', 'c', 'd'], series: [{ label: 's', values: [1, 2, 3, 4] }] });
    expect(raf).not.toHaveBeenCalled();
    expect(el.querySelectorAll('.wk-col')).toHaveLength(4);
    act(() => r.unmount()); el.remove(); vi.unstubAllGlobals();
  });
  it('its values can be read from the keyboard, one point at a time', () => {
    const { el, r } = mount({ type: 'chart', kind: 'line', categories: ['Mon', 'Tue', 'Wed'], series: [{ label: 'unit', values: [3, 5, 4] }] });
    const fig = el.querySelector<HTMLElement>('.wk-chart')!;
    expect(fig.tabIndex).toBe(0);
    act(() => { fig.focus(); });
    expect(el.querySelector('.wk-tip-head')?.textContent).toBe('Mon');
    act(() => { fig.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    expect(el.querySelector('.wk-tip-head')?.textContent).toBe('Tue');
    expect(fig.getAttribute('aria-describedby')).toBe(el.querySelector('.wk-tip')!.id);
    act(() => { fig.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); });
    expect(el.querySelector('.wk-tip-head')?.textContent).toBe('Wed');
    act(() => r.unmount()); el.remove();
  });
  it('carries its data as a table for screen readers', () => {
    const out = draw({ type: 'chart', kind: 'column', categories: ['Mon', 'Tue'], series: [{ label: 'unit', values: [3, 5] }] });
    expect(out).toMatch(/<table class="wk-sr">.*Mon.*3.*Tue.*5.*<\/table>/);
  });
  it('an item with a state tone takes the state colour in the donut, its legend, bars and columns', () => {
    const items = [{ label: 'Need you', value: 2, tone: 'warn' as const }, { label: 'Working', value: 4, tone: 'ok' as const }];
    expect(parseWidget({ blocks: [{ type: 'chart', kind: 'donut', items }] }).ok).toBe(true);
    expect(parseWidget({ blocks: [{ type: 'chart', kind: 'donut', items: [{ label: 'x', value: 1, tone: 'purple' }] }] }).ok).toBe(false);
    const donut = draw({ type: 'chart', kind: 'donut', items });
    expect(donut).toContain('stroke:var(--needs-ink)');
    expect(donut).toContain('background:var(--needs-ink)');
    expect(donut).toContain('stroke:var(--live)');
    expect(draw({ type: 'chart', kind: 'bar', items })).toContain('background:var(--needs-ink)');
    expect(draw({ type: 'chart', kind: 'column', items })).toContain('fill:var(--needs-ink)');
  });
});
