// The clock underneath recurring schedules: five-field cron ("minute hour day-of-month month
// day-of-week", as crontab reads it) and the next time it comes round in a time zone. Wall times
// are the owner's: "0 9 * * 1-5" is 09:00 on weekdays wherever the Mac is, through daylight-saving
// changes. A wall time that a spring-forward skips runs once, just after the gap; one that a
// fall-back repeats runs once, the first time. No clock or I/O of its own: shared by the main
// process (server/schedule) and the page's picker.

export interface Cron {
  minutes: number[];
  hours: number[];
  /** Days of the month (1-31), null when the field is "*". */
  days: Set<number> | null;
  /** Months, 1-12. */
  months: Set<number>;
  /** Days of the week, 0 (Sunday) to 6, null when the field is "*". */
  weekdays: Set<number> | null;
}

export class CronError extends Error {}

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function value(token: string, names: string[] | null, offset: number): number {
  const lower = token.toLowerCase();
  if (names) {
    const i = names.indexOf(lower.slice(0, 3));
    if (i >= 0 && /^[a-z]+$/.test(lower)) return i + offset;
  }
  if (!/^\d+$/.test(token)) throw new CronError(`"${token}" is not a number`);
  return Number(token);
}

function field(text: string, min: number, max: number, names: string[] | null = null, offset = 0): number[] {
  const out = new Set<number>();
  for (const part of text.split(',')) {
    if (part === '') throw new CronError('an empty list item');
    const [range, stepText] = part.split('/') as [string, string | undefined];
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) throw new CronError(`"${part}" has a bad step`);
    let lo: number;
    let hi: number;
    if (range === '*') { lo = min; hi = max; } else if (range.includes('-')) {
      const [a, b] = range.split('-') as [string, string];
      lo = value(a, names, offset);
      hi = value(b, names, offset);
    } else {
      lo = value(range, names, offset);
      hi = stepText === undefined ? lo : max;
    }
    if (lo < min || hi > max || lo > hi) throw new CronError(`"${part}" is outside ${min}-${max}`);
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return [...out].sort((a, b) => a - b);
}

/** Five fields, or a CronError saying which one is wrong. */
export function parseCron(text: string): Cron {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== 5) throw new CronError('a schedule needs five fields: minute hour day month weekday');
  const [mi, h, dom, mon, dow] = parts as [string, string, string, string, string];
  const label = (name: string, fn: () => number[]) => {
    try { return fn(); } catch (err) { throw new CronError(`${name}: ${(err as Error).message}`); }
  };
  const minutes = label('minute', () => field(mi, 0, 59));
  const hours = label('hour', () => field(h, 0, 23));
  const days = dom === '*' ? null : new Set(label('day of month', () => field(dom, 1, 31)));
  const months = new Set(label('month', () => field(mon, 1, 12, MONTH_NAMES, 1)));
  // 7 is Sunday too.
  const weekdays = dow === '*' ? null : new Set(label('weekday', () => field(dow, 0, 7, DAY_NAMES, 0)).map((d) => d % 7));
  return { minutes, hours, days, months, weekdays };
}

/** Whether the text is a cron this module takes. */
export function isCron(text: string): boolean {
  try { parseCron(text); return true; } catch { return false; }
}

// ── Wall clocks in a zone ────────────────────────────────────────────────────────────────────

const formats = new Map<string, Intl.DateTimeFormat>();
function format(zone: string): Intl.DateTimeFormat {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formats.set(zone, f);
  }
  return f;
}

/** The wall clock in `zone` at `t`, as if it were UTC (so differences give the zone's offset). */
export function wallAsUtc(t: number, zone: string): number {
  const parts = format(zone).formatToParts(t);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
}

/** The instant whose wall clock in `zone` reads y-m-d h:mm (month 0-based; days past the month's
    end roll over). In a spring-forward gap: the instant just after it; in a fall-back: the first. */
export function zonedTime(y: number, m: number, d: number, h: number, minute: number, zone: string): number {
  const wall = Date.UTC(y, m, d, h, minute);
  // Earlier offset first, so a repeated hour resolves to its first occurrence.
  const before = wall - (wallAsUtc(wall - 12 * 3_600_000, zone) - (wall - 12 * 3_600_000));
  const after = wall - (wallAsUtc(wall + 12 * 3_600_000, zone) - (wall + 12 * 3_600_000));
  const candidates = [before, after].sort((a, b) => a - b);
  for (const t of candidates) if (wallAsUtc(t, zone) === wall) return t;
  // The wall time does not exist (a spring-forward gap): it lands as far past the gap's start as
  // it was meant to be past it, which the later offset gives.
  return Math.max(...candidates);
}

/** The owner's time zone, as the Mac has it now. */
export const localZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** The date (y, month 0-based, d) and weekday of `t` on the wall in `zone`. */
export function wallDate(t: number, zone: string): { y: number; m: number; d: number; weekday: number; hour: number; minute: number } {
  const w = new Date(wallAsUtc(t, zone));
  return { y: w.getUTCFullYear(), m: w.getUTCMonth(), d: w.getUTCDate(), weekday: w.getUTCDay(), hour: w.getUTCHours(), minute: w.getUTCMinutes() };
}

/** How many days ahead the search goes: far enough for "29 Feb" in a leap year. */
const HORIZON_DAYS = 366 * 5;

/** The first time after `after` (strictly) that `cron` matches on the wall in `zone`, or null. */
export function nextCron(cron: Cron | string, after: number, zone: string): number | null {
  const c = typeof cron === 'string' ? parseCron(cron) : cron;
  const start = wallDate(after, zone);
  for (let offset = 0; offset <= HORIZON_DAYS; offset++) {
    const day = new Date(Date.UTC(start.y, start.m, start.d + offset));
    const y = day.getUTCFullYear();
    const m = day.getUTCMonth();
    const d = day.getUTCDate();
    if (!c.months.has(m + 1)) continue;
    const domOk = c.days === null || c.days.has(d);
    const dowOk = c.weekdays === null || c.weekdays.has(day.getUTCDay());
    // As cron reads it: with both restricted, either matching will do.
    const match = c.days !== null && c.weekdays !== null ? domOk || dowOk : domOk && dowOk;
    if (!match) continue;
    let best: number | null = null;
    for (const h of c.hours) {
      // Hours before the one `after` is in cannot come after it (on its own day).
      if (offset === 0 && h < start.hour - 1) continue;
      for (const minute of c.minutes) {
        const t = zonedTime(y, m, d, h, minute, zone);
        if (t > after && (best === null || t < best)) best = t;
      }
      if (best !== null && offset > 0) break;
    }
    if (best !== null) return best;
  }
  return null;
}

/** The shortest gap between the next few runs, to keep a recurring schedule from firing too often. */
export function shortestGap(cron: Cron | string, after: number, zone: string, count = 6): number {
  let t = after;
  let prev: number | null = null;
  let gap = Infinity;
  for (let i = 0; i < count; i++) {
    const next = nextCron(cron, t, zone);
    if (next === null) break;
    if (prev !== null) gap = Math.min(gap, next - prev);
    prev = next;
    t = next;
  }
  return gap;
}
