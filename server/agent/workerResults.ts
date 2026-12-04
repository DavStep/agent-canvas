// A result belongs to a marked submission. A newer answer in the same chat is never substituted.
import type { AssignmentQueue, WorkerAssignment } from '../../shared/types.ts';
import { readBrief } from '../../shared/brief.ts';
import { splitFiles } from '../../shared/attachments.ts';
import { finalAnswer } from '../../shared/finalAnswer.ts';
import { declaredOutcome } from '../../shared/outcome.ts';
import type { TaskUpdate } from '../engines/engine.ts';
import { randomUUID } from 'node:crypto';
import { loadJson, saveJsonAtomic } from '../persist.ts';
import type { ChatState } from '../../shared/chat.ts';

export type WorkerOutcome = 'finished' | 'blocked' | 'stopped' | 'interrupted' | 'permission' | 'unknown';
interface Delivery { title?: string; queue?: AssignmentQueue; createKey?: string; key: string; origin: string; worker: string | null; at: number; outcome?: WorkerOutcome; delivered?: boolean; sent?: boolean; superseded?: boolean; excerpt?: string }
interface File { deliveries: Delivery[] }
type Send = (text: string) => Promise<string>;
export type Deliver = (origin: string, worker: string | null, text: string, send: Send, key?: string, createKey?: string, queue?: AssignmentQueue) => Promise<string>;
const MAX = 1024;
const marker = (key: string) => `<!-- canvas-result ${key} -->`;
export function submissionKey(text: string) {
  if (!text.includes('<!-- canvas-result ')) return undefined;
  return /^(?:<!-- agent-canvas:brief [^\n]*? -->\n)?<!-- canvas-result ([a-zA-Z0-9-]+) -->(?:\n|$)/.exec(splitFiles(text).text)?.[1];
}
export function workerResult(state: Pick<ChatState, 'items' | 'turn'>, key: string, interrupted = false): { outcome: WorkerOutcome; excerpt?: string } | null {
  const index = state.items.findIndex(i => i.kind === 'user' && submissionKey(i.text) === key);
  if (index < 0) return null;
  const rest = state.items.slice(index + 1);
  const next = rest.findIndex(i => i.kind === 'user');
  const turn = next < 0 ? rest : rest.slice(0, next);
  const following = next >= 0 ? rest[next] : undefined;
  if (following?.kind === 'user' && /^\[Request interrupted by user/.test(following.text)) return { outcome: 'stopped' };
  const stopped = turn.some(i => i.kind === 'notice' && /^(Stopped|Turn (?:was )?stopped)[.!]?$/i.test(i.text));
  if (stopped) return { outcome: 'stopped' };
  const last = turn.at(-1);
  if ((last?.kind === 'notice' && last.level === 'error') || next < 0 && interrupted) return { outcome: 'interrupted' };
  if (next < 0 && state.turn === 'running') {
    return turn.some(i => i.kind === 'approval' && i.status === 'pending') ? { outcome: 'permission' } : null;
  }
  if (last?.kind === 'assistant' && /^API Error:/.test(last.text.trim())) return { outcome: 'interrupted' };
  // A second user message can steer an unfinished turn. Only a provider-designated final
  // answer or a previously observed terminal event can settle that older submission.
  const hasFinal = turn.some(i => i.kind === 'assistant' && i.final === true);
  if (next >= 0 && !hasFinal) return { outcome: 'unknown' };
  const answer = finalAnswer(turn).filter(i => !i.streaming && !i.commentary).map(i => i.text.trim()).join('\n').trim();
  if (/^(?:API Error:|You've hit your .*limit|Claude AI usage limit reached)/i.test(answer)) return { outcome: 'interrupted' };
  if (answer) return { outcome: declaredOutcome(answer)?.kind === 'blocked' ? 'blocked' : 'finished', excerpt: structuredClone(answer.length > 650 ? answer.slice(0, 649) + '…' : answer) };
  // Another submission can steer the same turn. Without its own final answer this one's outcome is unknown.
  return next >= 0 ? { outcome: 'unknown' } : null;
}

export class WorkerResults {
  private working = new Map<string, string>();
  private writes = Promise.resolve();
  private posting = new Map<string, Promise<void>>();
  // A newly created worker may finish before start() returns its authoritative card id.
  private early = new Map<string, Set<string>>();
  private sending = new Map<string, Promise<string>>();
  constructor(private file: string | null, private rows: Delivery[], private readonly deps: {
    changed?(): void;
    read(worker: string, keys: readonly string[]): Promise<{ state: ChatState; interrupted: boolean; uncertain?: boolean }>;
    post(origin: string, worker: string, key: string, outcome: WorkerOutcome, excerpt?: string): Promise<void>;
  }) {}
  static async open(file: string | null, deps: WorkerResults['deps']) {
    const data = file ? await loadJson<File>(file, { deliveries: [] }, (v): v is File => !!v && Array.isArray((v as File).deliveries)) : { deliveries: [] };
    return new WorkerResults(file, data.deliveries.filter(r => r && typeof r.key === 'string' && typeof r.origin === 'string' && Number.isFinite(r.at) && Date.now() - r.at < 35 * 86400000).slice(-MAX), deps);
  }
  assignments(): WorkerAssignment[] {
    return this.rows.flatMap(row => row.sent && row.worker
      ? [{ id: row.key, ...(this.working.get(row.worker) === row.key && { working: true as const }),
          ...(row.title && { title: row.title }), ...(row.queue && { queue: row.queue }), origin: row.origin, worker: row.worker, at: row.at, outcome: row.outcome ?? (row.superseded ? 'unknown' : 'pending') }]
      : []);
  }
  private save() {
    this.deps.changed?.();
    if (this.file) this.writes = this.writes.catch(() => {}).then(() => saveJsonAtomic(this.file!, { deliveries: this.rows }));
    return this.writes;
  }
  readonly deliver: Deliver = async (origin, worker, text, send, key = randomUUID(), createKey, queue) => {
    const active = this.sending.get(key);
    if (active) return active;
    const dispatch = this.dispatch(origin, worker, text, send, key, createKey, queue);
    this.sending.set(key, dispatch);
    try { return await dispatch; } finally { this.sending.delete(key); this.early.delete(key); }
  };
  private async dispatch(origin: string, worker: string | null, text: string, send: Send, key: string, createKey?: string, queue?: AssignmentQueue) {
    let row = this.rows.find(r => r.key === key);
    if (row?.worker && row.sent) return row.worker;
    if (!row) {
      row = { key, origin, worker, at: Date.now(), createKey, title: readBrief(text).mark?.title, ...(queue && { queue }) };
      if (this.rows.length >= MAX) {
        const evict = this.rows.findIndex(r => r.delivered || Date.now() - r.at > 35 * 86400000);
        if (evict < 0) throw new Error('Too many outstanding worker result deliveries.');
        this.rows.splice(evict, 1);
      }
      this.rows.push(row);
      await this.save();
    }
    // Keep the sender mark first so the brief still renders compactly.
    const brief = text.replace(/(<!-- agent-canvas:brief [^\n]*? -->\n)/, '$1' + marker(key) + '\n');
    let id: string;
    try { id = await send(brief === text ? marker(key) + '\n' + text : brief); }
    catch (err) { if (!row.sent) this.rows = this.rows.filter(r => r !== row); await this.save(); throw err; }
    row.worker = id;
    row.sent = true;
    await this.save().catch(console.error); // The provider already accepted this send.
    if (this.early.get(key)?.has(id)) {
      try {
        const { state, interrupted } = await this.deps.read(id, [key]);
        this.observe(id, state, interrupted);
      } catch (err) { console.error(err); }
    }
    return id;
  }
  previousCreate(origin: string, createKey: string): string | undefined {
    return this.rows.findLast(r => r.sent && r.origin === origin && r.createKey === createKey && Date.now() - r.at < 120_000)?.worker ?? undefined;
  }
  // Only an explicit, unambiguous upstream can join a rejection to a worker outcome.
  reference(origin: string, worker: string): string | undefined {
    const matches = this.rows.filter(r => r.origin === origin && r.worker === worker);
    return matches.length === 1 && !matches[0]!.superseded ? matches[0]!.key : undefined;
  }
  worker(key: string) { return this.rows.find(r => r.key === key)?.worker ?? undefined; }
  outcome(key: string): WorkerOutcome | 'pending' | undefined {
    const r = this.rows.find(r => r.key === key);
    return r?.delivered || r?.outcome === 'permission' ? r?.outcome : r?.sent ? 'pending' : undefined;
  }
  private trackTurn(worker: string, state: ChatState) {
    const last = state.turn === 'running' && state.items.findLast(i => i.kind === 'user');
    const key = last && submissionKey(last.text);
    if (key === this.working.get(worker) || (!key && !this.working.has(worker))) return;
    if (key) this.working.set(worker, key);
    else this.working.delete(worker);
    this.deps.changed?.();
  }
  // The same engine state that feeds the open chat is available on a terminal update even if the
  // chat is closed. Read a historical page only when recovering outstanding deliveries at startup.
  update(worker: string, u: TaskUpdate, state: ChatState, interrupted: boolean) {
    if (u.op === 'meta' && u.patch.turn || u.op === 'upsert' && u.item.kind === 'user') this.trackTurn(worker, state);
    if (u.op === 'upsert' && u.item.kind === 'user') {
      const key = submissionKey(u.item.text);
      for (const prior of this.rows) {
        if (prior.worker === worker && prior.sent && prior.key !== key && !prior.superseded && u.item.at >= prior.at) {
          prior.superseded = true;
          void this.save().catch(console.error);
        }
      }
      return;
    }
    // A Claude result can close an earlier queued submission while the newest one is still pending.
    if (u.op === 'queuedTurns' && u.remaining > 0) return;
    if (!(u.op === 'meta' && u.patch.turn === 'idle' || u.op === 'upsert' && (u.item.kind === 'approval' || u.item.kind === 'notice' && state.turn === 'idle') || u.op === 'queuedTurns')) return;
    for (const row of this.rows) {
      if (row.worker || !this.sending.has(row.key) || !workerResult(state, row.key, interrupted)) continue;
      const seen = this.early.get(row.key) ?? new Set<string>();
      if (seen.size < 16) seen.add(worker);
      this.early.set(row.key, seen);
    }
    this.observe(worker, state, interrupted);
  }
  async recover() {
    for (const worker of new Set(this.rows.filter(r => !r.delivered).map(r => r.worker))) {
      if (!worker) continue;
      try {
        for (const row of this.rows) {
          if (row.worker === worker && !row.delivered && row.outcome && row.outcome !== 'permission') this.post(row, worker, row.outcome, row.excerpt);
        }
        const keys = this.rows.filter(r => r.worker === worker && !r.delivered && !this.posting.has(r.key)).map(r => r.key);
        if (!keys.length) continue;
        const { state, interrupted, uncertain } = await this.deps.read(worker, keys);
        if (uncertain && !interrupted) continue;
        this.trackTurn(worker, state);
        this.observe(worker, state, interrupted);
        if (state.turn === 'idle') {
          for (const key of keys) {
            const row = this.rows.find(r => r.key === key);
            if (row && !row.delivered && !this.posting.has(key) && !row.outcome) {
              row.outcome = 'unknown';
              this.post(row, worker, 'unknown');
            }
          }
        }
      } catch (err) { console.error(err); }
    }
  }
  private observe(worker: string, state: ChatState, interrupted: boolean) {
    for (const row of this.rows) {
      if (row.worker !== worker || row.delivered || this.posting.has(row.key)) continue;
      const result = row.outcome && row.outcome !== 'permission' ? { outcome: row.outcome, excerpt: row.excerpt } : workerResult(state, row.key, interrupted);
      if (!result || result.outcome === 'permission') {
        if (row.outcome !== result?.outcome) { row.outcome = result?.outcome; void this.save().catch(console.error); }
        continue;
      }
      Object.assign(row, result);
      this.post(row, worker, result.outcome, result.excerpt);
    }
  }
  private post(row: Delivery, worker: string, outcome: WorkerOutcome, excerpt?: string) {
    if (this.posting.has(row.key)) return;
    const write = this.save().then(() => this.deps.post(row.origin, worker, row.key, outcome, excerpt)).then(async () => {
      row.delivered = true;
      delete row.excerpt;
      await this.save();
    }).catch(console.error).finally(() => { this.posting.delete(row.key); });
    this.posting.set(row.key, write);
  }
  async flush() { await Promise.all(this.posting.values()); await this.writes; }
}
