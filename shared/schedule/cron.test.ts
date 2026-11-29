import { describe, expect, it } from 'vitest';
import { CronError, nextCron, parseCron, shortestGap, wallDate, zonedTime } from './cron.ts';
import { clockWords, cronWords, inWords, parseWhen, WhenError, whenWords } from './words.ts';

const NY = 'America/New_York';
const YEREVAN = 'Asia/Yerevan';
const BERLIN = 'Europe/Berlin';
const at = (iso: string) => Date.parse(iso);
/** The wall clock of `t` in `zone`, as "2026-11-30 09:00 Mon". */
function wall(t: number | null, zone: string): string {
  if (t === null) return 'never';
  const w = wallDate(t, zone);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${w.y}-${p(w.m + 1)}-${p(w.d)} ${p(w.hour)}:${p(w.minute)} ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][w.weekday]}`;
}

describe('parseCron', () => {
  it('reads lists, ranges, steps and names', () => {
    const c = parseCron('*/15 9-17 * jan-mar mon-fri');
    expect(c.minutes).toEqual([0, 15, 30, 45]);
    expect(c.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect([...c.months]).toEqual([1, 2, 3]);
    expect([...c.weekdays!].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(c.days).toBeNull();
    expect([...parseCron('0 0 * * 7').weekdays!]).toEqual([0]);
  });
  it('says which field is wrong', () => {
    expect(() => parseCron('60 * * * *')).toThrow(/minute/);
    expect(() => parseCron('0 9 * *')).toThrow(CronError);
    expect(() => parseCron('0 25 * * *')).toThrow(/hour/);
    expect(() => parseCron('0 9 * * funday')).toThrow(/weekday/);
  });
});

describe('nextCron', () => {
  it('every weekday at 09:00 skips the weekend, in the owner\'s zone', () => {
    // Fri 27 Nov 2026, 10:00 in Yerevan (UTC+4).
    const fri = at('2026-11-27T06:00:00Z');
    const next = nextCron('0 9 * * 1-5', fri, YEREVAN);
    expect(wall(next, YEREVAN)).toBe('2026-11-30 09:00 Mon');
    expect(next).toBe(at('2026-11-30T05:00:00Z'));
  });
  it('is strictly after the moment given', () => {
    const nine = at('2026-11-30T05:00:00Z');
    expect(wall(nextCron('0 9 * * *', nine, YEREVAN), YEREVAN)).toBe('2026-12-01 09:00 Tue');
    expect(wall(nextCron('0 9 * * *', nine - 1, YEREVAN), YEREVAN)).toBe('2026-11-30 09:00 Mon');
  });
  it('the same cron lands on each zone\'s own wall clock', () => {
    const t = at('2026-11-29T00:00:00Z');
    expect(wall(nextCron('0 2 * * *', t, NY), NY)).toBe('2026-11-29 02:00 Sun');
    expect(wall(nextCron('0 2 * * *', t, YEREVAN), YEREVAN)).toBe('2026-11-30 02:00 Mon');
  });
  it('day of month and weekday together match either, as cron does', () => {
    const t = at('2026-11-29T12:00:00Z');
    expect(wall(nextCron('0 9 1 * 1', t, 'UTC'), 'UTC')).toBe('2026-11-30 09:00 Mon');
    expect(wall(nextCron('0 9 1 * *', t, 'UTC'), 'UTC')).toBe('2026-12-01 09:00 Tue');
  });
  it('finds 29 February years ahead', () => {
    expect(wall(nextCron('0 9 29 2 *', at('2026-03-01T00:00:00Z'), 'UTC'), 'UTC')).toBe('2028-02-29 09:00 Tue');
  });

  describe('daylight saving', () => {
    it('spring forward: a skipped 02:30 runs once, just after the gap, and the next day as usual', () => {
      // New York springs forward on Sun 8 Mar 2026: 02:00 EST becomes 03:00 EDT.
      const before = at('2026-03-07T05:00:00Z'); // Sat 00:00 EST
      const first = nextCron('30 2 * * *', before, NY)!;
      expect(wall(first, NY)).toBe('2026-03-07 02:30 Sat');
      const gap = nextCron('30 2 * * *', first, NY)!;
      expect(wall(gap, NY)).toBe('2026-03-08 03:30 Sun');
      const after = nextCron('30 2 * * *', gap, NY)!;
      expect(wall(after, NY)).toBe('2026-03-09 02:30 Mon');
    });
    it('fall back: a repeated 01:30 runs once, the first time', () => {
      // New York falls back on Sun 1 Nov 2026: 02:00 EDT becomes 01:00 EST.
      const sat = at('2026-10-31T12:00:00Z');
      const first = nextCron('30 1 * * *', sat, NY)!;
      expect(first).toBe(at('2026-11-01T05:30:00Z')); // 01:30 EDT (UTC-4)
      const next = nextCron('30 1 * * *', first, NY)!;
      expect(wall(next, NY)).toBe('2026-11-02 01:30 Mon');
    });
    it('09:00 stays 09:00 on the wall across the change', () => {
      const a = nextCron('0 9 * * *', at('2026-03-28T12:00:00Z'), BERLIN)!; // Sun 29 Mar 2026: Berlin springs forward
      const b = nextCron('0 9 * * *', a, BERLIN)!;
      expect(wall(a, BERLIN)).toBe('2026-03-29 09:00 Sun');
      expect(wall(b, BERLIN)).toBe('2026-03-30 09:00 Mon');
      expect(b - a).toBe(24 * 3_600_000);
      expect(a - nextCron('0 9 * * *', at('2026-03-27T12:00:00Z'), BERLIN)!).toBe(23 * 3_600_000);
    });
  });

  it('zonedTime resolves wall times in a zone', () => {
    expect(zonedTime(2026, 10, 30, 9, 0, YEREVAN)).toBe(at('2026-11-30T05:00:00Z'));
    expect(zonedTime(2026, 6, 1, 9, 0, NY)).toBe(at('2026-07-01T13:00:00Z'));
  });
  it('shortestGap measures the rhythm', () => {
    expect(shortestGap('*/5 * * * *', 0, 'UTC')).toBe(5 * 60_000);
    expect(shortestGap('0 9 * * 1-5', 0, 'UTC')).toBe(24 * 3_600_000);
  });
});

describe('words', () => {
  const now = at('2026-11-29T08:00:00Z'); // Sun 12:00 in Yerevan
  it('names common rhythms', () => {
    expect(cronWords('0 9 * * 1-5')).toBe('Every weekday at 09:00');
    expect(cronWords('0 2 * * *')).toBe('Every night at 02:00');
    expect(cronWords('30 8 * * *')).toBe('Every day at 08:30');
    expect(cronWords('0 10 * * 1')).toBe('Every Monday at 10:00');
    expect(cronWords('0 10 * * 1,3,5')).toBe('Every Monday, Wednesday and Friday at 10:00');
    expect(cronWords('0 * * * *')).toBe('Every hour');
    expect(cronWords('*/15 * * * *')).toBe('Every 15 minutes');
    expect(cronWords('0 9 1 * *')).toBe('Cron 0 9 1 * *');
  });
  it('says the next run in plain words', () => {
    expect(clockWords(at('2026-11-29T10:00:00Z'), now, YEREVAN)).toBe('today at 14:00');
    expect(clockWords(at('2026-11-30T05:00:00Z'), now, YEREVAN)).toBe('tomorrow at 09:00');
    expect(clockWords(at('2026-12-02T05:00:00Z'), now, YEREVAN)).toBe('Wednesday at 09:00');
    expect(clockWords(at('2026-12-20T05:00:00Z'), now, YEREVAN)).toBe('Dec 20 at 09:00');
    expect(inWords(now + 2 * 3_600_000 + 10 * 60_000, now)).toBe('in 2h 10m');
    expect(whenWords({ kind: 'limitReset', repeat: false }, now, YEREVAN)).toBe('When the usage limit resets');
  });
});

describe('parseWhen', () => {
  const now = at('2026-11-29T08:00:00Z'); // Sun 29 Nov 2026, 12:00 in Yerevan
  const p = (text: string) => parseWhen(text, now, YEREVAN);
  it('reads one-offs', () => {
    expect(p('in 2 hours')).toEqual({ kind: 'once', at: now + 2 * 3_600_000 });
    expect(p('in 30m')).toEqual({ kind: 'once', at: now + 30 * 60_000 });
    expect(p('in an hour')).toEqual({ kind: 'once', at: now + 3_600_000 });
    expect(p('at 14:30')).toEqual({ kind: 'once', at: at('2026-11-29T10:30:00Z') });
    expect(p('9am')).toEqual({ kind: 'once', at: at('2026-11-30T05:00:00Z') });
    expect(p('tomorrow at 09:00')).toEqual({ kind: 'once', at: at('2026-11-30T05:00:00Z') });
    expect(p('tonight at 2am')).toEqual({ kind: 'once', at: at('2026-11-29T22:00:00Z') });
    expect(p('wednesday at 10:00')).toEqual({ kind: 'once', at: at('2026-12-02T06:00:00Z') });
    expect(p('2026-12-01 09:00')).toEqual({ kind: 'once', at: at('2026-12-01T05:00:00Z') });
    expect(p('2026-12-01T09:00:00Z')).toEqual({ kind: 'once', at: at('2026-12-01T09:00:00Z') });
  });
  it('reads rhythms and crons', () => {
    expect(p('every weekday at 09:00')).toEqual({ kind: 'cron', cron: '0 9 * * 1-5' });
    expect(p('every night at 02:00')).toEqual({ kind: 'cron', cron: '0 2 * * *' });
    expect(p('Every day at 8:30am')).toEqual({ kind: 'cron', cron: '30 8 * * *' });
    expect(p('every monday at 10')).toEqual({ kind: 'cron', cron: '0 10 * * 1' });
    expect(p('every mon, wed and fri at 9')).toEqual({ kind: 'cron', cron: '0 9 * * 1,3,5' });
    expect(p('every hour')).toEqual({ kind: 'cron', cron: '0 * * * *' });
    expect(p('every 15 minutes')).toEqual({ kind: 'cron', cron: '*/15 * * * *' });
    expect(p('0 9 * * 1-5')).toEqual({ kind: 'cron', cron: '0 9 * * 1-5' });
    expect(p('cron: 0 2 * * *')).toEqual({ kind: 'cron', cron: '0 2 * * *' });
  });
  it('reads the limit trigger', () => {
    expect(p('when the usage limit resets')).toEqual({ kind: 'limitReset', repeat: false });
    expect(p('each time the limit resets')).toEqual({ kind: 'limitReset', repeat: true });
  });
  it('refuses what it cannot read, in a sentence', () => {
    expect(() => p('yesterday')).toThrow(WhenError);
    expect(() => p('every 2 minutes')).toThrow(/5 to 59/);
    expect(() => p('* * * * *')).toThrow(/every 5 minutes/);
    expect(() => p('2025-01-01 09:00')).toThrow(/passed/);
    expect(() => p('in 10 s')).toThrow(/a minute ahead/);
    expect(() => p('every weekday at 25:00')).toThrow(/no time of day/);
  });
});
