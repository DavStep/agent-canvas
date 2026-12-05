// The canvas agent and the daily routine publish through the same operation. Only counters,
// durations and note receipts live here. Usage already has its own local history.
import { detail, type DailyDetail, type FollowKind, type Incident, type RoutingFailure, type WaitSample, type WaitCause } from './routingMetrics.ts';
import type { WorkerOutcome } from './workerResults.ts';
import { readFile } from 'node:fs/promises';
import { requestOutcomes } from '../../shared/reportWidget.ts';
import { createHash } from 'node:crypto';
import { MAX_NOTES, newNote, type NoteItem } from '../../shared/boardNotes.ts';
import type { Layout, LayoutOp } from '../../shared/types.ts';
import type { AccountsView } from '../../shared/account.ts';
import { QUOTA_PROVIDERS, subscriptionUsage } from '../../shared/subscriptionUsage.ts';
import { compact, totalTokens, type UsageSummary } from '../../shared/usage.ts';
import { loadJson, saveJsonAtomic } from '../persist.ts';
import { dayKey } from '../usage/summary.ts';
import { agentNotePlace } from './noteTools.ts';

const DAY = 86_400_000;
const RETENTION = 14 * DAY;
const counters = { created: 0, continued: 0, verified: 0, replayed: 0, refused: 0, completed: 0, stopped: 0, elapsedMs: 0, linkedStarts: 0, linkedWaitMs: 0 };
type Counts = typeof counters;
export type ProcessEvent = Exclude<keyof Counts, 'elapsedMs' | 'linkedWaitMs'>;
interface Receipt { id: string; day: string; at: number; digest: string }
interface History { detailSince?: number; incidents?: Incident[]; details?: Record<string, DailyDetail>; since: number; days: Record<string, Counts>; notes: Receipt[]; zone?: string; initialized?: boolean }
interface Board {
  layout(): Layout;
  apply(op: LayoutOp): void;
  usage(): Promise<UsageSummary>;
  accounts?(): Promise<AccountsView>;
  outcome?(key: string): WorkerOutcome | 'pending' | undefined;
  worker?(key: string): string | undefined;
}
function valid(v: unknown): v is History {
  if (!v || typeof v !== 'object') return false;
  const h = v as History;
  return Number.isFinite(h.since) && !!h.days && typeof h.days === 'object' &&
    Object.entries(h.days).every(([day, c]) => /^\d{4}-\d{2}-\d{2}$/.test(day) && c &&
      Object.keys(counters).every(k => Number.isFinite(c[k as keyof Counts]) && c[k as keyof Counts] >= 0)) &&
    Array.isArray(h.notes) && h.notes.every(n => n && typeof n.id === 'string' && typeof n.day === 'string' &&
      typeof n.digest === 'string' && Number.isFinite(n.at));
}
const digest = (note: NoteItem) => createHash('sha256')
  .update(JSON.stringify([note.title, note.text, note.images, note.rows, note.hueIndex, ...(note.widget !== undefined ? [note.widget] : [])])).digest('hex');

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
const seconds = (ms: number) => `${Math.round(ms / 1000)}s`;
const stamp = (at: number) => `${dayKey(at)} ${String(new Date(at).getHours()).padStart(2, '0')}:${String(new Date(at).getMinutes()).padStart(2, '0')}`;
const reasons = {
  self: 'the orchestrator targeted its own chat', scope: 'the target was unavailable or outside the project',
  arguments: 'the tool arguments were invalid', previous: 'the original assignment failed or was removed',
  upstream: 'the named prerequisite could not be found', permission: 'the worker was waiting for permission',
  busy: 'the worker was occupied', rejected: 'the routing tool returned an error',
};
const inline = (s: string) => s.replace(/[^\p{L}\p{N} .:_-]/gu, ' ').trim().slice(0, 80);
const sessionRef = (s: string) => '`' + inline(s) + '`';

function processReport(history: History, usage: UsageSummary, now: number, outcome?: Board['outcome'], worker?: Board['worker'], accounts?: AccountsView) {
  const today = dayKey(now), week = daysAgo(now, 7), prior = daysAgo(now, 14), yesterday = daysAgo(now, 1);
  const current = total(history.days, week, today), previous = total(history.days, prior, week);
  const live = history.days[today] ?? counters;
  const activity = usage.days.some(d => d.day >= week && d.day < today && (d.overhead > 0 || d.work > 0));
  const incidents = (history.incidents ?? []).filter(i => dayKey(i.at) >= week && i.at <= now);
  if (!Object.values(current).some(Boolean) && !Object.values(live).some(Boolean) && !activity && !incidents.length &&
      !Object.keys(history.details ?? {}).some(d => d >= week && d <= today)) return null;
  const start = new Date(now); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - 7);
  const lines = ['## Routing and outcomes',
    `Routing coverage · ${stamp(Math.max(+start, history.since))} through ${yesterday} end of day (local).`];
  if (dayKey(history.since) >= today) lines[1] = `Routing began ${stamp(history.since)} local. The seven-day window through ${yesterday} has no routing coverage.`;
  if (history.detailSince && history.detailSince > +start && history.detailSince !== history.since)
    lines.push(`Detailed routing receipts and queue observation began ${stamp(history.detailSince)} local.`);
  lines.push(`New assignments ${current.created} · follow-up deliveries ${current.continued} · independent verification assignments ${current.verified}.`,
    `Canvas requests · ${current.completed} finished · ${current.stopped} stopped (independent totals).`);
  if (current.completed) lines.push(`Mean elapsed ${seconds(current.elapsedMs / current.completed)} across ${current.completed} finished requests.`);
  const rows = Object.entries(history.details ?? {}).filter(([day]) => day >= week && day < today).map(([, d]) => d);
  const kinds = detail().follow;
  for (const d of rows) for (const k of Object.keys(kinds) as FollowKind[]) kinds[k] += d.follow[k] ?? 0;
  const unknown = Math.max(0, current.continued - kinds.steering - kinds.reuse - kinds.retry);
  lines.push(`Observed coordination · ${kinds.steering} in-turn steers · ${kinds.reuse} available workers reused · ${kinds.retry} declared retries · ${unknown} other or unclassified follow-ups. Separate actions: ${kinds.status} targeted status reads · ${current.replayed} repeated create requests reused an assignment.`);
  if (current.continued > kinds.steering + kinds.reuse + kinds.retry + kinds.other) lines.push('Earlier follow-up totals have no recorded kind.');
  if (current.linkedStarts) {
    const waits = rows.reduce((s, d) => ({ n: s.n + d.waits, dep: s.dep + d.dependency, ready: s.ready + d.ready, unknown: s.unknown + d.unknown }), { n: 0, dep: 0, ready: 0, unknown: 0 });
    lines.push(`Linked queue · mean ${seconds(current.linkedWaitMs / current.linkedStarts)} from enqueue to start across ${current.linkedStarts} starts.`);
    if (waits.n) lines.push(`Measured split (${waits.n} starts) · mean ${seconds(waits.dep / waits.n)} waiting for dependencies · ${seconds(waits.ready / waits.n)} ready but waiting · ${seconds(waits.unknown / waits.n)} unobserved or launching.`);
    if (waits.n < current.linkedStarts) lines.push(`${current.linkedStarts - waits.n} earlier starts have no wait breakdown.`);
    const longest = rows.map(d => d.longest).filter(d => !!d).sort((a,b) => b.ms - a.ms)[0];
    if (longest) lines.push(`Longest ready wait · ${seconds(longest.ms)} for ${sessionRef(longest.destination)}. Largest observed cause: ${longest.cause}.`);
  }
  if (Object.values(live).some(Boolean)) lines.push(`Today through ${stamp(now)} local · ${live.created} assignments · ${live.continued} follow-ups · ${live.completed} finished · ${live.stopped} stopped · ${live.refused} routing rejections.`);
  if (current.refused || live.refused || incidents.length) {
    lines.push('## Routing rejections', `Through yesterday · ${current.refused} rejected. Today so far · ${live.refused}.`);
    for (const i of incidents.slice(-5).reverse()) {
      const state = i.delivery ? outcome?.(i.delivery) : undefined;
      const source = i.worker ?? (i.delivery && worker?.(i.delivery));
      const advice = i.reason === 'permission' ? 'At rejection the next action was an owner approval. Check its current state in the chat.'
        : state === 'finished' && i.reason === 'self' ? 'Worker finished. The result is in the originating chat. No relay action needed.'
        : state === 'permission' ? 'Worker is waiting for permission. Review its approval.'
        : state === 'pending' ? 'No terminal worker result recorded yet. Check the linked worker for its current status.'
        : state === 'blocked' || state === 'stopped' || state === 'interrupted' ? `Worker ${state}. Review the worker result before continuing.`
        : 'Worker outcome unknown. Inspect the tool result to decide whether action is needed.';
      lines.push(`${stamp(i.at)} · ${i.project} · ${i.action} rejected because ${reasons[i.reason]}. ${advice} Inspect ${i.origin ? sessionRef(i.origin) : 'the project orchestrator'}${source ? ' · worker ' + sessionRef(source) : ''}.`);
    }
    if (incidents.length > 5) lines.push(`Showing the latest 5 of ${incidents.length} retained receipts in this window including today.`);
    const missing = current.refused + live.refused - incidents.length;
    if (missing > 0) lines.push(`${missing === 1 ? '1 rejection has' : missing + ' rejections have'} only an aggregate count. Cause, task outcome and need for action are unknown.`);
  }
  const snapshot: string[] = [];
  const headlines: string[] = [];
  for (const provider of ['claude', 'codex'] as const) {
    const quota = subscriptionUsage(accounts?.[provider], now, now);
    headlines.push(`${QUOTA_PROVIDERS[provider]} · ${quota.headline}`);
    const readings = quota.rows.map(row => `${row.label} · ${row.value} · ${row.timing}`);
    snapshot.push([`**${QUOTA_PROVIDERS[provider]}**`, ...readings, quota.notice, quota.advice].filter(Boolean).join('\n'));
  }
  lines.unshift('## Subscription usage', `Account usage at publication · ${headlines.join(' / ')}`,
    `Account-wide snapshot · ${stamp(now)} local. Check Settings → Account for current limits.`, ...snapshot);
  lines.push('## Local activity',
    `30-day usage · ${daysAgo(now, 29)} through ${stamp(now)} local · coordination ${compact(totalTokens(usage.overhead))} tokens · workers ${compact(totalTokens(usage.work))} tokens, including cache reads and writes.`);
  if (usage.since !== null && dayKey(usage.since) > daysAgo(now, 29)) lines.push(`Available usage records begin ${stamp(usage.since)} local. Earlier usage is unknown.`);
  if (dayKey(history.since) < prior && current.completed && previous.completed) {
    const priorMean = previous.elapsedMs / previous.completed;
    const delta = Math.round((current.elapsedMs / current.completed - priorMean) / 1000);
    lines.push(`Finished requests took ${delta ? seconds(Math.abs(delta) * 1000) + (delta > 0 ? ' longer' : ' shorter') : 'the same time'} on average versus the preceding week (${previous.completed} finished, mean ${seconds(priorMean)}). Task mix can change.`);
  } else lines.push('Timing comparison incomplete. It needs finished requests in two fully observed weeks.');
  lines.push('Expires after 14 days. Edit or duplicate this note to keep it.');
  const hasToday = Object.values(live).some(Boolean);
  const window = hasToday ? live : current;
  const widget = hasToday || dayKey(history.since) < today
    ? requestOutcomes(hasToday ? 'Report day' : 'Past week', window.completed, window.stopped) : null;
  return { text: lines.join('\n\n'), widget };
}

const reportId = (day: string) => 'note:' + createHash('sha256').update('canvas-process-report/' + day).digest('hex').slice(0, 32);

/** Older layouts only kept the publisher's date-derived id and note title. */
export function restoreReportKinds(layout: Layout, receipts: ReadonlySet<string> = new Set()): Layout {
  if (!layout.notes) return layout;
  return { ...layout, notes: layout.notes.map(note => {
    if (note.kind || !/^note:[a-f0-9]{32}$/.test(note.id)) return note;
    const day = /^Process report · (\d{4}-\d{2}-\d{2})$/.exec(note.title)?.[1];
    if (receipts.has(note.id) || (day && reportId(day) === note.id) || (note.editedAt && reportId(dayKey(note.editedAt)) === note.id))
      return { ...note, kind: 'process-report' };
    return note;
  }) };
}

// A renamed legacy note edited on a later day can only be identified by its publisher receipt.
export async function restorePublishedReports(layout: Layout, receiptFile: string): Promise<Layout> {
  const restored = restoreReportKinds(layout);
  if (!restored.notes?.some(n => !n.kind && /^note:[a-f0-9]{32}$/.test(n.id))) return restored;
  try {
    const history: unknown = JSON.parse(await readFile(receiptFile, 'utf8'));
    if (valid(history)) return restoreReportKinds(restored, new Set(history.notes.filter(r => reportId(r.day) === r.id).map(r => r.id)));
  } catch { /* The layout's own publisher identities still work without the receipts. */ }
  return restored;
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
    if (history.detailSince === undefined) { history.detailSince = now(); await reports.save(); }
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

  record(event: ProcessEvent, elapsedMs = 0, at = this.now()): void {
    const day = dayKey(at);
    const count = this.history.days[day] ??= { ...counters };
    count[event]++;
    if (event === 'completed') count.elapsedMs += Math.max(0, elapsedMs);
    if (event === 'linkedStarts') count.linkedWaitMs += Math.max(0, elapsedMs);
    this.trimDays();
    void this.save().catch(console.error);
  }

  private daily() {
    this.history.details ??= {};
    return this.history.details[dayKey(this.now())] ??= detail();
  }
  follow(kind: FollowKind) {
    this.daily().follow[kind]++;
    this.trimDays();
    void this.save().catch(console.error);
  }
  failure(failure: RoutingFailure, delivery?: string, worker?: string) {
    const incidents = this.history.incidents ??= [];
    const at = this.now();
    incidents.push({ ...failure, project: inline(failure.project), at, ...(delivery && { delivery, worker: worker && inline(worker) }) });
    this.history.incidents = incidents.slice(-128);
    this.record('refused', 0, at);
  }
  linked(elapsed: number, wait: WaitSample) {
    const d = this.daily();
    d.waits++; d.dependency += wait.dependency; d.ready += wait.ready; d.unknown += wait.unknown;
    if (wait.ready > (d.longest?.ms ?? 0)) {
      const [cause] = (Object.keys(wait.causes) as WaitCause[]).sort((a,b) => wait.causes[b] - wait.causes[a]);
      d.longest = { ms: wait.ready, destination: inline(wait.destination), cause: cause! };
    }
    this.record('linkedStarts', elapsed);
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
    const accounts = await this.board.accounts?.();
    const body = processReport(this.history, usage, now, this.board.outcome, this.board.worker, accounts);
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
    const lastId = this.history.notes.at(-1)?.id;
    const width = layout.notes?.find(n => n.id === lastId)?.width ?? 320;
    const id = reportId(today);
    const note: NoteItem = { ...newNote(agentNotePlace(layout, zone.id), {
      id, title: `Process report · ${today}`, ...body, editedAt: now, width,
    }), kind: 'process-report' };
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
    if (this.history.incidents) this.history.incidents = this.history.incidents.filter(i => dayKey(i.at) >= oldest);
    for (const day of Object.keys(this.history.details ?? {})) if (day < oldest) delete this.history.details![day];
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
