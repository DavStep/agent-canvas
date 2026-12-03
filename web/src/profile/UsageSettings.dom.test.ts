// @vitest-environment jsdom
// Settings → Usage: the headline, the table by source, the chart's bars and the period picker,
// over the demo's summary.
import { chooseOption } from '../components/dropdownTestUtils.ts';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CanvasBridge } from '../../../shared/bridge.ts';
import { demoUsageSummary } from '../../../server/usage/demo.ts';
import { layoutChart, niceMax, tickLabel, CHART } from './usageChart.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const NOW = Date.parse('2026-11-27T09:00:00.000Z');
const usage = vi.fn<CanvasBridge['usage']>(async (period) => demoUsageSummary(period, NOW, '/demo/agent'));
let UsageSettings: typeof import('./UsageSettings.tsx').UsageSettings;

beforeAll(async () => {
  (window as { canvas?: Partial<CanvasBridge> }).canvas = { usage };
  ({ UsageSettings } = await import('./UsageSettings.tsx'));
});

let host: HTMLElement | null = null;
let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); host = root = null; });

async function mount(props: Partial<Parameters<typeof UsageSettings>[0]> = {}, expand = true) {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => { root!.render(createElement(UsageSettings, { data: { accounts: null, refresh() {}, readAt: null, error: null, loading: false }, ...props })); });
  if (expand) await act(async () => {
    host!.querySelector('details')!.open = true;
    host!.querySelector('details')!.dispatchEvent(new Event('toggle'));
  });
  return host;
}

describe('UsageSettings', () => {
  it('opens on current account quotas, outside the local activity period', async () => {
    const now = Date.now();
    const account = { signedIn: true, subscription: true, email: null, plan: 'pro', note: null };
    const refresh = vi.fn();
    const el = await mount({ data: { loading: false, error: null, readAt: now, refresh, accounts: {
      claude: { ...account, provider: 'claude', windows: [
        { label: '5 h', usedPercent: 0, resetsAt: null }, { label: 'Weekly Opus', usedPercent: 95, resetsAt: now + 3600000 },
      ] },
      codex: { ...account, provider: 'codex', windows: [{ label: 'Weekly', usedPercent: null, resetsAt: null }] },
    } } }, false);
    expect(el.textContent).toContain('0% used');
    expect(el.textContent).toContain('For optional Claude work under the Weekly Opus limit');
    expect(el.textContent).toContain('Not reported');
    expect(el.textContent).not.toContain('$');
    expect(el.querySelector('.us-chart')).toBeNull();
    await act(async () => el.querySelector('button')!.click());
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('leads with the overhead for the last 7 days, then the chart and the table by source', async () => {
    const el = await mount();
    expect(usage).toHaveBeenLastCalledWith('7d');
    expect(el.querySelector('.us-metrics')!.previousElementSibling!.textContent).toMatch(/^Agent canvas overhead in the last 7 days$/);
    expect([...el.querySelectorAll('.us-metrics dd')].map(metric => metric.textContent)).toEqual(['8.1M', '$7.08', '10%']);
    expect(el.querySelectorAll('.us-chart .us-day-hit')).toHaveLength(7);
    const rows = [...el.querySelectorAll('.us-table tbody tr')].map(r => r.querySelector('th')!.textContent);
    expect(rows).toEqual([
      'Agent canvas overhead', 'Canvas agent/demo/agent · plan usage', 'Orchestrator · storefrontplan usage', 'Orchestrator · billing-apiplan usage',
      'Work sessions', 'Claude sessions', 'Codex sessions',
    ].map(t => t.replace('/demo/agent', 'Claude login')));
    expect(el.querySelector('.us-table thead')!.textContent).toBe('SourceTurnsTokensEst. costShare');
    await act(async () => { el.querySelectorAll<HTMLButtonElement>('.us-views button')[1]!.click(); });
    expect(el.querySelector('.us-table thead')!.textContent).toBe('SourceInputOutputCache readCache write');
    expect(el.querySelector('.us-note')!.textContent).toContain('Only the provider reports subscription usage');
  });

  it('reads another period when one is picked, and leaves the chart out for today', async () => {
    const el = await mount();
    const select = el.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Usage period"]')!;
    await chooseOption(select, 'today');
    expect(usage).toHaveBeenLastCalledWith('today');
    expect(el.querySelector('.us-metrics')!.previousElementSibling!.textContent).toMatch(/today$/);
    expect(el.querySelector('.us-chart')).toBeNull();
  });

  it('opens a costliest turn whose chat is a card, and only those', async () => {
    const opened: string[] = [];
    const el = await mount({ canOpen: (id) => id.startsWith('demo-orch'), onOpenChat: (id) => opened.push(id) });
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('button.us-turn')];
    expect(buttons.length).toBeGreaterThan(0);
    expect(el.querySelectorAll('.us-turn').length).toBe(5);
    await act(async () => { buttons[0]!.click(); });
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatch(/^demo-orch/);
  });
});

describe('the usage chart', () => {
  const days = [{ day: '2026-11-25', overhead: 1, work: 9 }, { day: '2026-11-26', overhead: 0, work: 0 }, { day: '2026-11-27', overhead: 2, work: 0 }];

  it('plots total and overhead on one scale, retaining zero usage days', () => {
    const c = layoutChart(days, 'day', 712);
    expect(c.max).toBe(10);
    expect(c.points[0]!.total).toBe(CHART.top);
    expect(c.points[0]!.overhead).toBeCloseTo(c.baseline - (c.baseline - CHART.top) / 10);
    expect(c.points[1]!.total).toBe(c.baseline);
    expect(c.points[2]!.total).toBe(c.points[2]!.overhead);
    expect(c.points.map(x => x.label)).toEqual(['Wed', 'Thu', 'Fri']);
  });

  it('labels a long run by date, about one label per 56px, always the last', () => {
    const month = Array.from({ length: 30 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, overhead: 1, work: 1 }));
    const labels = layoutChart(month, 'day', 712).points.map(b => b.label).filter(Boolean);
    expect(labels.at(-1)).toBe('30 Nov');
    const last = layoutChart(month, 'day', 712).points.at(-1)!;
    expect(last.alignEnd).toBe(true);
    expect(labels.length).toBeGreaterThan(5);
    expect(labels.length).toBeLessThan(15);
  });

  it('rounds the scale and its ticks', () => {
    expect([niceMax(0), niceMax(0.3), niceMax(7), niceMax(23), niceMax(2524)]).toEqual([1, 0.5, 10, 25, 5000]);
    expect([tickLabel(0), tickLabel(0.25), tickLabel(12.5), tickLabel(2500)]).toEqual(['$0', '$0.25', '$12.5', '$2.5K']);
  });
});
