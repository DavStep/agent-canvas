// Account → Local activity history's chart as numbers: daily or weekly points for total cost and overhead, with a clean y scale and the x labels that fit.
import type { UsageDay } from '../../../shared/usage.ts';

export const CHART = { height: 144, left: 40, right: 12, top: 10, bottom: 24 } as const;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** YYYY-MM-DD as a local date. */
export function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
}

/** "Thu 26 Nov", or "Week of 23 Nov". */
export function dayTitle(day: string, unit: 'day' | 'week'): string {
  const d = parseDay(day);
  const date = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return unit === 'week' ? `Week of ${date}` : `${WEEKDAYS[d.getDay()]} ${date}`;
}

/** A round top for the y axis: 1, 2 or 5 times a power of ten, at or above `max`. */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= max) return m * p;
  return 10 * p;
}

export const tickLabel = (v: number): string =>
  v === 0 ? '$0' : v >= 1000 ? `$${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}K` : `$${Number(v.toPrecision(4))}`;

export function layoutChart(days: UsageDay[], unit: 'day' | 'week', width: number) {
  const { height, left, right, top, bottom } = CHART;
  const baseline = height - bottom;
  const max = niceMax(Math.max(0, ...days.map(d => d.overhead + d.work)));
  const slot = Math.max(1, width - left - right) / Math.max(1, days.length);
  const y = (v: number) => baseline - (v / max) * (baseline - top);
  const every = Math.max(1, Math.ceil(56 / slot));
  const points = days.map((d, i) => {
    const date = parseDay(d.day);
    const label = (days.length - 1 - i) % every !== 0 ? null
      : unit === 'day' && days.length <= 8 ? WEEKDAYS[date.getDay()]! : `${date.getDate()} ${MONTHS[date.getMonth()]}`;
    const x = left + slot * (i + 0.5);
    return { x, total: y(d.work + d.overhead), overhead: y(d.overhead), label, alignEnd: x + 20 > width - right };
  });
  const ticks = [0, max / 2, max].map(v => ({ y: y(v), label: tickLabel(v) }));
  return { max, ticks, points, slot, baseline };
}
