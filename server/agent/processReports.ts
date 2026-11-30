// The canvas agent and the daily routine publish through the same operation. Only counters,
// durations and note receipts live here. Usage already has its own local history.
import { createHash } from 'node:crypto';
import { MAX_NOTES, newNote, type NoteItem } from '../../shared/boardNotes.ts';
import type { Layout, LayoutOp } from '../../shared/types.ts';
import { compact, totalTokens, usd, type UsageSummary } from '../../shared/usage.ts';
import { loadJson, saveJsonAtomic } from '../persist.ts';
import { dayKey } from '../usage/summary.ts';
import { agentNotePlace } from './noteTools.ts';

const DAY = 86_400_000;
const RETENTION = 14 * DAY;
const counters = { created: 0, continued: 0, verified: 0, replayed: 0, refused: 0, completed: 0, stopped: 0, elapsedMs: 0, linkedStarts: 0, linkedWaitMs: 0 };
type Counts = typeof counters;
export type ProcessEvent = Exclude<keyof Counts, 'elapsedMs' | 'linkedWaitMs'>;
interface Receipt { id: string; day: string; at: number; digest: string }
interface Spend { overhead: number; work: number }
interface History { baseline?: Spend; since: number; days: Record<string, Counts>; notes: Receipt[]; zone?: string; initialized?: boolean }
interface Board {
  layout(): Layout;
  apply(op: LayoutOp): void;
  usage(): Promise<UsageSummary>;
}
function valid(v: unknown): v is History {
  if (!v || typeof v !== 'object') return false;
  const h = v as History;
  return Number.isFinite(h.since) && !!h.days && typeof h.days === 'object' &&
    Object.entries(h.days).every(([day, c]) => /^\d{4}-\d{2}-\d{2}$/.test(day) && c &&
      Object.keys(counters).every(k => Number.isFinite(c[k as keyof Counts]) && c[k as keyof Counts] >= 0)) &&
    (!h.baseline || (Number.isFinite(h.baseline.overhead) && Number.isFinite(h.baseline.work))) &&
    Array.isArray(h.notes) && h.notes.every(n => n && typeof n.id === 'string' && typeof n.day === 'string' &&
      typeof n.digest === 'string' && Number.isFinite(n.at));
}
const digest = (note: NoteItem) => createHash('sha256')
  .update(JSON.stringify([note.title, note.text, note.images, note.rows, note.hueIndex])).digest('hex');

function daysAgo(now: number, days: number): string {
  const date = new Date(now);
  date.setDate(date.getDate() - days);
  return dayKey(+date);
}
function total(days: History['days'], start: string, end: string): Counts {
  const sum = { ...counters };
  for (const [day, count] of Object.entries(days)) {
    if (day < start || day >= end) continue;
    for (const key of Object.keys(counters) as (keyof Counts)[]) sum[key] += count[key];
  }
  return sum;
}
const rate = (count: number, n: number) => n ? Math.round(100 * count / n) : null;

function spend(usage: UsageSummary, from: string, end: string): Spend {
  return usage.days.filter(d => d.day >= from && d.day < end)
    .reduce((sum, d) => ({ overhead: sum.overhead + d.overhead, work: sum.work + d.work }), { overhead: 0, work: 0 });
}

export function processReport(history: History, usage: UsageSummary, now: number): string | null {
  const today = dayKey(now), week = daysAgo(now, 7), prior = daysAgo(now, 14);
  const current = total(history.days, week, today), previous = total(history.days, prior, week);
  const live = history.days[today] ?? counters;
  const costs = spend(usage, week, today), base = spend(usage, prior, week);
  const tracked = Object.values(current).some(Boolean) || Object.values(live).some(Boolean);
  if (!tracked && !costs.overhead && !costs.work) return null;
  const lines = [
    `**Seven days through ${daysAgo(now, 1)}**`,
    `Coordination ${usd(costs.overhead)} · work ${usd(costs.work)} at estimated API prices.`,
    `${current.created} worker assignments · ${current.continued} follow-ups · ${current.verified} declared independent checks.`,
    `${current.completed} finished canvas requests · ${current.stopped} stopped.`,
  ];
  if (current.linkedStarts) lines.push(`${current.linkedStarts} linked steps started after a mean ${Math.round(current.linkedWaitMs / current.linkedStarts / 1000)}s in the queue, including time spent waiting for upstream work.`);
  if (current.completed) lines.push(`Mean elapsed time for finished requests was ${Math.round(current.elapsedMs / current.completed / 1000)}s.`);
  const share = rate(costs.overhead, costs.overhead + costs.work), oldShare = rate(base.overhead, base.overhead + base.work);
  if (share !== null && oldShare !== null && usage.since !== null && dayKey(usage.since) <= prior) {
    lines.push(`Coordination share of priced usage was ${share}% versus ${oldShare}% the preceding week.`);
  }
  if (history.baseline && share !== null && dayKey(history.since) < week) {
    const before = rate(history.baseline.overhead, history.baseline.overhead + history.baseline.work);
    if (before !== null) lines.push(`Before rollout, coordination accounted for ${before}% of priced usage over seven days. The latest seven days are at ${share}%.`);
  }
  lines.push(`Last 30 calendar days including today: ${compact(totalTokens(usage.overhead))} coordination tokens and ${compact(totalTokens(usage.work))} worker tokens, including cache reads and writes.`);
  if (usage.overhead.unpriced || usage.work.unpriced) lines.push('Spend excludes models without a known price.');
  if (dayKey(history.since) < prior && current.completed && previous.completed) {
    const priorMean = previous.elapsedMs / previous.completed;
    const currentMean = current.elapsedMs / current.completed;
    const delta = Math.round((currentMean - priorMean) / 1000);
    const change = delta > 0 ? `${delta}s longer` : delta < 0 ? `${-delta}s shorter` : 'unchanged to the nearest second';
    lines.push(`Finished requests took ${change} on average versus the preceding week (${previous.completed} finished, mean ${Math.round(priorMean / 1000)}s). Task mix can change between weeks.`);
    const currentShare = rate(current.continued, current.continued + current.created);
    const previousShare = rate(previous.continued, previous.continued + previous.created);
    if (currentShare !== null && previousShare !== null) lines.push(`Follow-ups accounted for ${currentShare}% of routing actions versus ${previousShare}% previously.`);
  } else lines.push(`Routing measurement began ${dayKey(history.since)}. A timing comparison needs completed requests in two fully observed weeks.`);
  if (current.replayed) lines.push(`${current.replayed} repeated create requests reused a previous assignment.`);
  if (current.refused) lines.push(`${current.refused} routing attempts failed. Inspect their tool results before retrying.`);
  if (current.continued > current.created && current.continued > 1) lines.push('Follow-ups outnumbered new assignments. Check whether recurring acceptance criteria belong in the initial brief.');
  else if (current.verified) lines.push('Check whether each independent verification covered a changed build or a distinct integration target.');
  if (Object.values(live).some(Boolean)) lines.push(`Today so far: ${live.created} assignments, ${live.continued} follow-ups, ${live.completed} finished and ${live.refused} refusals.`);
  lines.push('This note expires in 14 days. Edit its contents or keep a duplicate to retain it.');
  return lines.join('\n\n');
}

export class ProcessReports {
  private writes = Promise.resolve();
  private publishing: Promise<string | null> | null = null;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;
  private constructor(private readonly file: string | null, private history: History, private board: Board, private now: () => number) {}

  static async open(file: string | null, board: Board, now = Date.now): Promise<ProcessReports> {
    const empty: History = { since: now(), days: {}, notes: [] };
    const history = file ? await loadJson(file, empty, valid) : empty;
    const reports = new ProcessReports(file, history, board, now);
    reports.prune();
    return reports;
  }

  // A deleted or disabled routine stays that way across relaunch.
  async initializeRoutine(enable: () => Promise<void>): Promise<void> {
    if (this.history.initialized) return;
    await enable();
    this.history.initialized = true;
    await this.save();
  }

  record(event: ProcessEvent, elapsedMs = 0): void {
    const day = dayKey(this.now());
    const count = this.history.days[day] ??= { ...counters };
    count[event]++;
    if (event === 'completed') count.elapsedMs += Math.max(0, elapsedMs);
    if (event === 'linkedStarts') count.linkedWaitMs += Math.max(0, elapsedMs);
    this.trimDays();
    void this.save().catch(console.error);
  }

  publish(): Promise<string | null> {
    return this.publishing ??= this.writeReport().finally(() => { this.publishing = null; });
  }

  private async writeReport(): Promise<string | null> {
    this.prune();
    const now = this.now(), today = dayKey(now);
    const prior = this.history.notes.find(n => n.day === today);
    if (prior) return `Already published the process report for ${today}.`;
    const usage = await this.board.usage();
    if (usage.backfilling) return null;
    const baselineStart = daysAgo(this.history.since, 7);
    if (!this.history.baseline && usage.since !== null && usage.from !== null &&
        dayKey(usage.since) <= baselineStart && dayKey(usage.from) <= baselineStart) {
      this.history.baseline = spend(usage, baselineStart, dayKey(this.history.since));
    }
    const body = processReport(this.history, usage, now);
    if (!body) return null;
    const layout = this.board.layout();
    if ((layout.notes?.length ?? 0) >= MAX_NOTES) throw new Error('The board is at its note limit.');
    let zone = layout.zones.find(z => z.id === this.history.zone);
    if (!zone) {
      const name = 'Process reports';
      zone = layout.zones.find(z => z.kind === 'custom' && z.name === name);
      if (!zone) {
        this.board.apply({ type: 'createZone', name });
        zone = this.board.layout().zones.find(z => z.kind === 'custom' && z.name === name);
      }
      if (!zone) throw new Error('Could not create the Process reports zone.');
      this.history.zone = zone.id;
    }
    const id = 'note:' + createHash('sha256').update('canvas-process-report/' + today).digest('hex').slice(0, 32);
    const note = newNote(agentNotePlace(layout, zone.id), { id, title: `Process report · ${today}`, text: body, editedAt: now });
    this.board.apply({ type: 'addNote', note });
    const saved = this.board.layout().notes?.find(n => n.id === id);
    if (!saved) throw new Error('Could not save the process report on the board.');
    this.history.notes.push({ id, day: today, at: saved.editedAt ?? now, digest: digest(note) });
    this.arm();
    await this.save();
    return `Published “${note.title}” in ${zone.name}.`;
  }

  private trimDays(): void {
    const oldest = daysAgo(this.now(), 34);
    for (const day of Object.keys(this.history.days)) if (day < oldest) delete this.history.days[day];
  }
  private prune(): void {
    const expired = this.history.notes.filter(n => this.now() - n.at >= RETENTION);
    for (const receipt of expired) {
      const note = this.board.layout().notes?.find(n => n.id === receipt.id);
      if (note && digest(note) === receipt.digest && note.editedAt === receipt.at) this.board.apply({ type: 'removeNote', id: note.id });
    }
    this.history.notes = this.history.notes.filter(n => !expired.includes(n));
    const days = Object.keys(this.history.days).length;
    this.trimDays();
    if (expired.length || days !== Object.keys(this.history.days).length) void this.save().catch(console.error);
    this.arm();
  }
  private arm(): void {
    clearTimeout(this.timer);
    if (this.stopped || !this.history.notes.length) return;
    const first = Math.min(...this.history.notes.map(n => n.at)) + RETENTION;
    this.timer = setTimeout(() => this.prune(), Math.max(1, Math.min(RETENTION, first - this.now())));
    this.timer.unref();
  }
  private save(): Promise<void> {
    const file = this.file;
    if (file) this.writes = this.writes.catch(() => {}).then(() => saveJsonAtomic(file, this.history));
    return this.writes;
  }
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.publishing;
    await this.writes;
  }
}
