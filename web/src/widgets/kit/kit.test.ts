import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Shell } from './Shell.tsx';
import { Row, Dot } from './Row.tsx';
import { Num } from './Num.tsx';
import { Icon, ICON_NAMES } from './Icon.tsx';
import { Empty } from './Empty.tsx';
import { Tooltip } from './Tooltip.tsx';

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe('Shell', () => {
  it('draws the header anatomy: icon, title, sub, live mark, footer', () => {
    const out = html(h(Shell, { place: 'chat', title: 'Usage', sub: 'This week', icon: 'usage', live: true, footer: 'Estimated at API prices' }, h('p', null, 'body')));
    expect(out).toContain('class="wk-shell is-chat"');
    expect(out).toContain('<h3 class="wk-title">Usage</h3>');
    expect(out).toContain('class="wk-sub"');
    expect(out).toContain('class="wk-live"');
    expect(out).toContain('class="wk-foot"');
    expect(out).toContain('<svg');
  });
  it('says "as of" when not live', () => {
    const out = html(h(Shell, { place: 'stage', title: 'T', asOf: Date.UTC(2026, 11, 1, 12, 4) }, null));
    expect(out).toContain('class="wk-asof"');
    expect(out).not.toContain('wk-live');
  });
  it('has no header at all without a title or header content', () => {
    expect(html(h(Shell, { place: 'chat' }, h('p', null, 'x')))).not.toContain('wk-head');
  });
});

describe('Row and Dot', () => {
  it('shows state as a dot and a word, as a button when it opens something', () => {
    const out = html(h(Row, { tone: 'warn', label: 'Checkout', detail: 'Wants permission', onClick: () => {} }));
    expect(out).toMatch(/^<button[^>]*class="wk-row is-warn"/);
    expect(out).toContain('class="wk-dot is-warn"');
    expect(out).toContain('Wants permission');
  });
  it('is a plain row without onClick, detail in mono only when asked', () => {
    expect(html(h(Row, { label: 'a', detail: 'main', mono: true }))).toMatch(/^<div class="wk-row is-idle".*wk-detail is-mono/);
  });
  it('dot tones are the semantic set', () => {
    expect(html(h(Dot, { tone: 'busy' }))).toBe('<span class="wk-dot is-busy" aria-hidden="true"></span>');
  });
});

describe('Num', () => {
  it('renders the final formatted value when not animating', () => {
    expect(html(h(Num, { value: 1_200_000, kind: 'tokens', animate: false }))).toBe('<span class="wk-num">1.2M tokens</span>');
  });
  it('renders the starting value when it will count up', () => {
    expect(html(h(Num, { value: 42, animate: true }))).toBe('<span class="wk-num">0</span>');
  });
});

describe('Icon, Empty, Tooltip', () => {
  it('draws every named icon and nothing for an unknown name', () => {
    for (const n of ICON_NAMES) expect(html(h(Icon, { name: n }))).toContain('<svg');
    expect(html(h(Icon, { name: 'nope' as never }))).toBe('');
  });
  it('loading is announced and busy; empty says why in one line', () => {
    expect(html(h(Empty, { text: 'Reading usage…', shape: 'chart', loading: true }))).toMatch(/role="status".*aria-busy="true"/);
    const empty = html(h(Empty, { text: 'None right now.', shape: 'rows' }));
    expect(empty).toContain('None right now.');
    expect(empty).not.toContain('aria-busy');
  });
  it('tooltip rows: swatch, name, value', () => {
    const out = html(h(Tooltip, { x: 50, y: 5, title: 'Tue', rows: [{ color: 'var(--chart-5)', label: 'unit', value: '44 s' }] }));
    expect(out).toContain('class="wk-tip"');
    expect(out).toContain('44 s');
    expect(out).toContain('background:var(--chart-5)');
  });
});

describe('Tooltip near an edge', () => {
  it('opens inward at the chart\'s edges and centred in the middle', () => {
    expect(renderToStaticMarkup(h(Tooltip, { x: 4, y: 10, rows: [] }))).toContain('class="wk-tip is-start"');
    expect(renderToStaticMarkup(h(Tooltip, { x: 96, y: 10, rows: [] }))).toContain('class="wk-tip is-end"');
    expect(renderToStaticMarkup(h(Tooltip, { x: 50, y: 10, rows: [] }))).toContain('class="wk-tip"');
  });
});
