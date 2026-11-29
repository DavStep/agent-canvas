// The clock badge on a card that has a schedule: a small alarm clock and when it next runs
// ("09:00", "Mon", "limit", "paused"), with every schedule on the card, its rhythm and next run
// in words, in the tooltip. Drawn from the board's shared `now`: no timer per card.
import { clockWords, hhmm, nextWords, whenWords } from '../../../shared/schedule/words.ts';
import { wallDate } from '../../../shared/schedule/cron.ts';
import type { ScheduleView } from '../../../shared/schedule/types.ts';
import { useCardSchedules, useScheduleState } from './store.ts';

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The badge's few characters: the time within a day, the weekday within a week, else the date. */
export function shortNext(at: number, now: number, zone: string): string {
  const w = wallDate(at, zone);
  if (at - now < 20 * 3_600_000) return hhmm(w.hour, w.minute);
  if (at - now < 6 * 86_400_000) return DAY[w.weekday]!;
  return `${MONTH[w.m]} ${w.d}`;
}

/** One schedule's lines in the tooltip. */
export function statusWords(v: ScheduleView, now: number, zone: string): string {
  if (v.status === 'paused') return v.pausedReason ?? 'Paused';
  if (v.status === 'done') return 'Done';
  if (v.status === 'waiting-limit') {
    return `Waiting for the usage limit to reset${v.limitResetsAt ? ` (${clockWords(v.limitResetsAt, now, zone)})` : ''}`;
  }
  if (v.when.kind === 'limitReset') return 'Runs when a usage limit that holds it resets';
  return `Next ${nextWords(v.nextAt, now, zone)}`;
}

export function badgeTooltip(list: readonly ScheduleView[], now: number, zone: string): string {
  return list.map((v) => `${v.title} → ${v.targetLabel}\n${whenWords(v.when, now, zone)} · ${statusWords(v, now, zone)}`).join('\n\n');
}

export function AlarmIcon() {
  return (
    <svg className="card-icon sch-icon" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="9" r="5" /><path d="M8 6.5V9l1.8 1.2M3 3.5 4.6 2M13 3.5 11.4 2" />
    </svg>
  );
}

export function ScheduleBadge({ cardId, now }: { cardId: string; now: number }) {
  const all = useCardSchedules(cardId);
  const { zone } = useScheduleState();
  const list = all.filter((v) => v.status !== 'done');
  if (list.length === 0) return null;
  const live = list.filter((v) => v.status !== 'paused');
  const timed = live.filter((v) => v.status === 'scheduled' && v.nextAt !== null).sort((a, b) => a.nextAt! - b.nextAt!);
  const label = timed[0] ? shortNext(timed[0].nextAt!, now, zone) : live.length > 0 ? 'limit' : 'paused';
  const tip = badgeTooltip(list, now, zone);
  return (
    <span className={`sch-badge${live.length === 0 ? ' is-paused' : ''}`} title={tip} aria-label={`Scheduled. ${tip.replace(/\n+/g, '. ')}`} data-schedule-badge="">
      <AlarmIcon />{label}{list.length > 1 && <small>+{list.length - 1}</small>}
    </span>
  );
}
