import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WidgetCard, WidgetDataProvider, type WidgetData } from '../agui/Widget.tsx';
import type { UsageSummary } from '../../../shared/usage.ts';

const usage = { period: '7d', days: [{ day: '2026-11-30', work: 5, overhead: 1 }, { day: '2026-12-01', work: 7, overhead: 2 }], rows: [] } as unknown as UsageSummary;

describe('widgets read usage through WidgetData', () => {
  it('draws a usage-bound chart from usageFor, with no voice call around it', () => {
    const data: WidgetData = { snapshot: null, layout: null, now: 0, ask: () => {}, usageFor: () => usage };
    const html = renderToStaticMarkup(createElement(WidgetDataProvider, { value: data },
      createElement(WidgetCard, { widget: { id: 'w-u', at: 0, blocks: [{ type: 'chart', kind: 'column', usage: '7d' }] }, place: 'chat' })));
    expect(html).not.toContain('Loading usage');
    expect(html).toContain('12/01');
  });
});
