// Schedules in plain words, both ways: "Every weekday at 09:00" and "next tomorrow at 09:00 · in
// 14h" for the badge, the picker and Settings → Routines, and the friendly phrases the agents'
// tools and the picker take ("in 2 hours", "every night at 02:00", "when the usage limit resets",
// or a cron). Times are 24-hour, on the owner's wall clock (`zone`).
import { CronError, nextCron, parseCron, shortestGap, wallDate, zonedTime } from './cron.ts';
import { MIN_GAP_MS, type ScheduleWhen } from './types.ts';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');
export const hhmm = (h: number, m: number): string => `${pad(h)}:${pad(m)}`;

/** "09:00" today, "tomorrow at 09:00", "Monday at 09:00" within the week, else "Dec 3 at 09:00". */
export function clockWords(at: number, now: number, zone: string): string {
  const w = wallDate(at, zone);
  const today = wallDate(now, zone);
  const dayIndex = (d: { y: number; m: number; d: number }) => Math.round(Date.UTC(d.y, d.m, d.d) / 86_400_000);
  const days = dayIndex(w) - dayIndex(today);
  const time = hhmm(w.hour, w.minute);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  if (days === -1) return `yesterday at ${time}`;
  if (days > 1 && days < 7) return `${DAYS[w.weekday]} at ${time}`;
  return `${MONTHS[w.m]} ${w.d}${w.y !== today.y ? `, ${w.y}` : ''} at ${time}`;
}

/** "in 45s", "in 12m", "in 2h 10m", "in 3d"; "now" once it is due. */
export function inWords(at: number, now: number): string {
  const s = Math.round((at - now) / 1000);
  if (s <= 0) return 'now';
  if (s < 60) return `in ${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `in ${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 === 0 ? `in ${h}h` : `in ${h}h ${m % 60}m`;
  return `in ${Math.round(h / 24)}d`;
}

const listDays = (set: Set<number>): string => {
  const sorted = [...set].sort((a, b) => a - b);
  if (sorted.join() === '1,2,3,4,5') return 'weekday';
  if (sorted.join() === '0,6') return 'weekend day';
  return sorted.map((d) => DAYS[d]).join(', ').replace(/, ([^,]*)$/, ' and $1');
};

/** "Every weekday at 09:00", "Every night at 02:00", "Every Monday at 10:00", "Every hour at :15",
    "Every 15 minutes"; a cron these do not cover reads "Cron 0 9 1 * *". */
export function cronWords(text: string): string {
  let c;
  try { c = parseCron(text); } catch { return `Cron ${text}`; }
  const fields = text.trim().split(/\s+/);
  const everyMonth = c.months.size === 12;
  if (!everyMonth || c.days !== null) return `Cron ${text.trim()}`;
  const [mi, h] = fields as [string, string];
  const step = /^\*\/(\d+)$/.exec(mi);
  if (h === '*' && c.weekdays === null) {
    if (step) return `Every ${step[1]} minutes`;
    if (c.minutes.length === 1) return c.minutes[0] === 0 ? 'Every hour' : `Every hour at :${pad(c.minutes[0]!)}`;
    return `Cron ${text.trim()}`;
  }
  if (c.minutes.length !== 1 || c.hours.length !== 1) return `Cron ${text.trim()}`;
  const time = hhmm(c.hours[0]!, c.minutes[0]!);
  if (c.weekdays === null || c.weekdays.size === 7) {
    const hour = c.hours[0]!;
    return hour < 5 || hour >= 22 ? `Every night at ${time}` : `Every day at ${time}`;
  }
  return `Every ${listDays(c.weekdays)} at ${time}`;
}

/** The schedule's rhythm in words. */
export function whenWords(when: ScheduleWhen, now: number, zone: string): string {
  switch (when.kind) {
    case 'once': return `Once, ${clockWords(when.at, now, zone)}`;
    case 'cron': return cronWords(when.cron);
    case 'limitReset': return when.repeat ? 'Each time a usage limit resets' : 'When the usage limit resets';
  }
}

/** The next run in words: "tomorrow at 09:00 · in 14h". */
export function nextWords(nextAt: number | null, now: number, zone: string): string {
  if (nextAt === null) return '';
  return nextAt <= now ? 'due now' : `${clockWords(nextAt, now, zone)} · ${inWords(nextAt, now)}`;
}

// ── Reading a phrase ─────────────────────────────────────────────────────────────────────────

export class WhenError extends Error {}

const DAY_WORDS: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/** "09:00", "9", "9am", "9:30 pm", "noon", "midnight" → hour and minute. */
export function parseClock(text: string): { h: number; m: number } | null {
  const t = text.trim().toLowerCase().replace(/\.$/, '');
  if (t === 'noon' || t === 'midday') return { h: 12, m: 0 };
  if (t === 'midnight') return { h: 0, m: 0 };
  const match = /^(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/.exec(t);
  if (!match) return null;
  let h = Number(match[1]);
  const m = match[2] === undefined ? 0 : Number(match[2]);
  const meridiem = match[3];
  if (m > 59) return null;
  if (meridiem) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (meridiem.startsWith('p') ? 12 : 0);
  } else if (h > 23) return null;
  return { h, m };
}

const UNITS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };
function unitMs(word: string): number | null {
  const w = word.toLowerCase();
  if (/^(s|secs?|seconds?)$/.test(w)) return UNITS.s!;
  if (/^(m|mins?|minutes?)$/.test(w)) return UNITS.m!;
  if (/^(h|hrs?|hours?)$/.test(w)) return UNITS.h!;
  if (/^(d|days?)$/.test(w)) return UNITS.d!;
  if (/^(w|weeks?)$/.test(w)) return UNITS.w!;
  return null;
}

/** The next h:mm on the wall after `now` (today or tomorrow). */
function nextClock(h: number, m: number, now: number, zone: string, dayOffset = 0): number {
  const today = wallDate(now, zone);
  let t = zonedTime(today.y, today.m, today.d + dayOffset, h, m, zone);
  if (dayOffset === 0 && t <= now) t = zonedTime(today.y, today.m, today.d + 1, h, m, zone);
  return t;
}

function checkCron(cron: string, now: number, zone: string): ScheduleWhen {
  try { parseCron(cron); } catch (err) { throw new WhenError(`That cron does not read: ${(err as CronError).message}.`); }
  if (nextCron(cron, now, zone) === null) throw new WhenError('That cron never comes round.');
  if (shortestGap(cron, now, zone) < MIN_GAP_MS) throw new WhenError('A recurring schedule runs at most every 5 minutes.');
  return { kind: 'cron', cron: cron.trim().split(/\s+/).join(' ') };
}

/**
 * A phrase as a ScheduleWhen, on the owner's wall clock in `zone`:
 * - once: "in 2 hours", "in 30m", "at 14:30", "14:30", "tonight at 2am", "tomorrow at 09:00",
 *   "monday at 10:00", "2026-12-01 09:00" (or ISO with a zone, "2026-12-01T09:00:00Z");
 * - recurring: "every weekday at 09:00", "every night at 02:00", "every day at 8am",
 *   "every monday at 10:00", "every mon,wed,fri at 9", "every weekend at 10", "every hour",
 *   "every 15 minutes", or a five-field cron ("0 2 * * *", also "cron 0 2 * * *");
 * - "when the usage limit resets", and "each time the usage limit resets".
 * Throws a WhenError with a sentence for anything else.
 */
export function parseWhen(phrase: string, now: number, zone: string): ScheduleWhen {
  const text = phrase.trim().replace(/\s+/g, ' ');
  const lower = text.toLowerCase();
  if (lower === '') throw new WhenError('Say when: "in 2 hours", "every weekday at 09:00", or "when the usage limit resets".');

  if (/\blimit\b/.test(lower) && /\breset/.test(lower)) {
    return { kind: 'limitReset', repeat: /^(each|every)\b|\b(each|every) time\b|\bwhenever\b/.test(lower) };
  }
  const cronText = lower.replace(/^cron:?\s*/, '');
  if (/^[\d*\/,\-a-z]+( [\d*\/,\-a-z]+){4}$/.test(cronText) && /^[\d*]/.test(cronText)) return checkCron(cronText, now, zone);

  const inMatch = /^in (\d+(?:\.\d+)?) ?([a-z]+)$/.exec(lower) ?? /^in (an?|one) ([a-z]+)$/.exec(lower);
  if (inMatch) {
    const n = /^\d/.test(inMatch[1]!) ? Number(inMatch[1]) : 1;
    const unit = unitMs(inMatch[2]!);
    if (unit === null) throw new WhenError(`"${inMatch[2]}" is no unit of time: use minutes, hours or days.`);
    const at = now + Math.round(n * unit);
    if (at - now < 60_000) throw new WhenError('Schedule it at least a minute ahead.');
    return { kind: 'once', at };
  }

  const every = /^every (.+?)(?: at (.+))?$/.exec(lower);
  if (every) {
    const what = every[1]!.trim();
    const clock = every[2] === undefined ? null : parseClock(every[2]);
    if (every[2] !== undefined && clock === null) throw new WhenError(`"${every[2]}" is no time of day: use 09:00 or 9am.`);
    const stepMatch = /^(\d+) ?(minutes?|mins?|hours?|hrs?)$/.exec(what);
    if (stepMatch) {
      const n = Number(stepMatch[1]);
      if (/^h/.test(stepMatch[2]!)) {
        if (n < 1 || n > 23) throw new WhenError('Every 1 to 23 hours.');
        return checkCron(`0 */${n} * * *`, now, zone);
      }
      if (n < 5 || n > 59) throw new WhenError('Every 5 to 59 minutes.');
      return checkCron(`*/${n} * * * *`, now, zone);
    }
    if (what === 'hour') return checkCron(`${clock?.m ?? 0} * * * *`, now, zone);
    const at = clock ?? (what === 'night' ? { h: 2, m: 0 } : what === 'morning' ? { h: 9, m: 0 } : what === 'evening' ? { h: 18, m: 0 } : null);
    if (at === null) throw new WhenError(`Say a time: "every ${what} at 09:00".`);
    const fields = `${at.m} ${at.h} * *`;
    if (/^(day|night|morning|evening|daily)$/.test(what)) return checkCron(`${fields} *`, now, zone);
    if (/^(weekday|weekdays|workday|workdays)$/.test(what)) return checkCron(`${fields} 1-5`, now, zone);
    if (/^(weekend|weekends|weekend day)$/.test(what)) return checkCron(`${fields} 0,6`, now, zone);
    const days = what.split(/\s*(?:,|\band\b|\s)\s*/).filter(Boolean).map((d) => DAY_WORDS[d.slice(0, 3)]);
    if (days.length > 0 && days.every((d) => d !== undefined)) return checkCron(`${fields} ${[...new Set(days)].sort().join(',')}`, now, zone);
    throw new WhenError(`"every ${what}" does not read: try "every weekday at 09:00" or "every monday at 10:00".`);
  }

  // An instant with its own zone (ISO), or a local date and time.
  if (/^\d{4}-\d{2}-\d{2}t.*(z|[+-]\d{2}:?\d{2})$/.test(lower)) {
    const at = Date.parse(text);
    if (Number.isNaN(at)) throw new WhenError(`"${text}" is no date.`);
    return once(at, now);
  }
  const date = /^(\d{4})-(\d{2})-(\d{2})(?:[ t](?:at )?(.+))?$/.exec(lower);
  if (date) {
    const clock = date[4] === undefined ? { h: 9, m: 0 } : parseClock(date[4].replace(/^(\d{1,2}:\d{2}):\d{2}(\.\d+)?$/, '$1'));
    if (clock === null) throw new WhenError(`"${date[4]}" is no time of day.`);
    return once(zonedTime(Number(date[1]), Number(date[2]) - 1, Number(date[3]), clock.h, clock.m, zone), now);
  }
  const day = /^(today|tonight|tomorrow|sun\w*|mon\w*|tue\w*|wed\w*|thu\w*|fri\w*|sat\w*)(?: at)? (.+)$/.exec(lower);
  if (day) {
    const clock = parseClock(day[2]!);
    if (clock === null) throw new WhenError(`"${day[2]}" is no time of day.`);
    const word = day[1]!;
    if (word === 'today' || word === 'tonight') {
      const today = wallDate(now, zone);
      return once(zonedTime(today.y, today.m, today.d + (word === 'tonight' && clock.h < 5 ? 1 : 0), clock.h, clock.m, zone), now);
    }
    if (word === 'tomorrow') return once(nextClock(clock.h, clock.m, now, zone, 1), now);
    const target = DAY_WORDS[word.slice(0, 3)];
    if (target === undefined) throw new WhenError(`"${word}" is no day.`);
    const today = wallDate(now, zone);
    let ahead = (target - today.weekday + 7) % 7;
    let at = zonedTime(today.y, today.m, today.d + ahead, clock.h, clock.m, zone);
    if (at <= now) { ahead += 7; at = zonedTime(today.y, today.m, today.d + ahead, clock.h, clock.m, zone); }
    return once(at, now);
  }
  const clock = parseClock(lower.replace(/^at /, ''));
  if (clock) return once(nextClock(clock.h, clock.m, now, zone), now);
  throw new WhenError(`"${text}" does not read as a time: try "in 2 hours", "tomorrow at 09:00", "every weekday at 09:00", "every night at 02:00", "when the usage limit resets", or a cron like "0 9 * * 1-5".`);
}

function once(at: number, now: number): ScheduleWhen {
  if (at <= now) throw new WhenError('That time has passed.');
  return { kind: 'once', at };
}
