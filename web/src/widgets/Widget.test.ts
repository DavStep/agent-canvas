// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseWidget } from '../../../shared/widgets/schema.ts';
import { BlockView, WidgetCard, WidgetDataProvider, type WidgetData } from './Widget.tsx';
import { forgetArrivals } from './kit/motion.ts';
import { FIXTURE_LAYOUT, FIXTURE_NOW, FIXTURE_SNAPSHOT, FIXTURE_WIDGETS, fixtureUsage } from './fixtures.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const data: WidgetData = { snapshot: FIXTURE_SNAPSHOT, layout: FIXTURE_LAYOUT, now: FIXTURE_NOW, ask: () => {}, usageFor: fixtureUsage };
const render = (key: string) => {
  const f = FIXTURE_WIDGETS.find((x) => x.key === key)!;
  return renderToStaticMarkup(h(WidgetDataProvider, { value: data }, h(WidgetCard, { widget: f.widget, place: 'chat' })));
};

describe('fixtures', () => {
  it('every fixture but the unknown block passes the render_widget schema', () => {
    for (const f of FIXTURE_WIDGETS) {
      if (f.key === 'unknown') continue;
      const r = parseWidget({ title: f.widget.title, blocks: f.widget.blocks });
      expect(r.ok, `${f.key}: ${r.ok ? '' : r.issues}`).toBe(true);
    }
  });
});

describe('WidgetCard on the kit', () => {
  it.each(FIXTURE_WIDGETS.map((f) => f.key))('draws %s in a kit shell', (key) => {
    const out = render(key);
    expect(out).toContain('class="wk-shell is-chat"');
    expect(out).not.toContain('NaN');
    expect(out).not.toMatch(/class="[^"]*agui-/);
  });
  it('draws an unknown block as a line of text', () => {
    expect(render('unknown')).toContain('<p class="wk-fallback">A map block this version does not know</p>');
  });
  it('bound status rows follow the canvas, state as dot and word', () => {
    const out = render('status');
    expect(out.indexOf('Checkout: fix the coupon total')).toBeLessThan(out.indexOf('Payments: webhook retries'));
    expect(out).toContain('wk-row is-warn');
    expect(out).toContain('wk-row is-error');
    expect(out).toContain('class="wk-live"');
  });
  it('an empty bound list says so in one line', () => {
    expect(render('status-empty')).toContain('None right now.');
  });
  it('stats figures are kit numbers', () => {
    expect(render('stats')).toMatch(/<span class="wk-num[^"]*"[^>]*>11<\/span>/);
  });
  it('cards draw facts and rows, state as a dot', () => {
    const zone = render('card-zone');
    expect(zone).toContain('class="wk-stats"');
    expect(render('card-session')).toContain('class="wk-facts"');
    expect(zone).toContain('Checkout: fix the coupon total');
    expect(render('card-session')).toContain('wk-dot is-busy');
    expect(render('card-usage')).toContain('$50.30');
  });
  it('a long table shows eight rows and offers the rest', () => {
    const out = render('table-long');
    expect((out.match(/<tr/g) ?? []).length).toBe(9);
    expect(out).toContain('Show all 50 rows');
  });
  it('blocks of a new widget carry their stagger index', () => {
    expect(renderToStaticMarkup(h(WidgetDataProvider, { value: data }, h(BlockView, { block: { type: 'text', markdown: 'x' }, index: 2 })))).toContain('--i:2');
  });
});

describe('actions keep the Confirm gate', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  it('a tool button asks first, and runs only after Confirm, with confirmed', async () => {
    const runTool = vi.fn(async () => ({ text: 'Stopped.', isError: false }));
    vi.stubGlobal('canvasVoice', { tools: async () => [{ name: 'stop_session', write: true }], runTool });
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const f = FIXTURE_WIDGETS.find((x) => x.key === 'actions')!;
    await act(async () => root.render(h(WidgetDataProvider, { value: data }, h(WidgetCard, { widget: f.widget, place: 'chat' }))));
    const stop = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Stop payments')!;
    await act(async () => { stop.click(); });
    expect(host.textContent).toContain('Confirm');
    expect(runTool).not.toHaveBeenCalled();
    const confirm = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Confirm')!;
    await act(async () => { confirm.click(); });
    expect(runTool).toHaveBeenCalledWith('stop_session', { id: 's5' }, true);
    expect(host.textContent).toContain('Stopped.');
    act(() => root.unmount());
  });
});

describe('arrival on the stage', () => {
  it('a widget first seen on the stage arrives even when it was made earlier', () => {
    forgetArrivals(); // the tests above filled the at-once cap
    const widget = { id: 'w-stage-old', title: 'Old', at: 0, blocks: [{ type: 'text', markdown: 'hi' }] } as never;
    const stage = renderToStaticMarkup(h(WidgetDataProvider, { value: data }, h(WidgetCard, { widget, place: 'stage' })));
    const chat = renderToStaticMarkup(h(WidgetDataProvider, { value: data }, h(WidgetCard, { widget: { ...(widget as object), id: 'w-chat-old' } as never, place: 'chat' })));
    expect(stage).toContain('data-arrive');
    expect(chat).not.toContain('data-arrive');
  });
});
