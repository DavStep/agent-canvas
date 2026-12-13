// Every session's artifacts, kept under <data home>/artifacts/<session id>/ (AGENTS.md
// "Artifacts"). A session saves its screenshots, recordings and walkthrough.json there itself;
// the app adds what it captured: the plan, the to-do list and the edits read from the chat
// (capture.ts), copies of evidence saved elsewhere (a /tmp/verify-* folder, an image or video
// path the session named: `captured/`, so it survives /tmp being cleared), and the owner's
// comments. The app's own files sit in `.canvas/`: index.json (what was captured), comments.json
// and thumbs/. Never inside a repository: screenshots of the owner's canvas are private.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ChatState } from '../../shared/chat.ts';
import { mediaKind } from '../../shared/chatMedia.ts';
import {
  EMPTY_COUNTS, hasArtifacts, isReviewDraft, steeringMessage, type ReviewSelection, type ArtifactCounts, type ChangedFile, type CheckItem, type CommentAnchor, type CommentMessage,
  type CommentThread, type Delivery, type MediaArtifact, type PlanArtifact, type SessionArtifacts, type TaskList, type Walkthrough,
} from '../../shared/artifacts.ts';
import { MAX_PROMPT, type RunView } from '../../shared/runs.ts';
import type { SessionView } from '../../shared/types.ts';
import { captureChat, type Captured, type CapturedEdit } from './capture.ts';
import { linkReplies, newCommentId, parseThreads, settleDeliveries, type Delivered } from './comments.ts';
import { MANIFEST_NAME, MAX_MANIFEST_BYTES, parseManifest, readManifest, type WalkthroughManifest, type ManifestResult } from './manifest.ts';

export const APP_DIR = '.canvas';
export const CAPTURED_DIR = 'captured';
export const INBOX_DIR = 'inbox';

const MAX_MEDIA = 60;
const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
const MAX_VIDEO_BYTES = 400 * 1024 * 1024;
const MAX_INLINE_BYTES = 12 * 1024 * 1024;
const MAX_EDITS = 600;
/** The hunks kept for one session, and shown for one file. */
const MAX_EDIT_BYTES = 4 * 1024 * 1024;
const MAX_FILE_DIFF = 400 * 1024;
const MAX_FOLDER_ENTRIES = 300;
const MAX_THREADS = 400;
/** A file's time may sit a little before the session's first record. */
const SLACK_MS = 5_000;
const SAVE_MS = 400;
const INBOX_KEEP_MS = 14 * 24 * 3600_000;

/** A folder whose name says it holds evidence: its media are swept when a session names it. */
const EVIDENCE_DIR = /(?:^|[-_./\s])(?:verify|verif|screenshots?|shots|evidence|artifacts?|recordings?|captures?|walkthroughs?|proof)(?:$|[-_./\s])/i;

/** The folder name for a card: the provider's own session id (a Claude session's UUID, a Codex
    thread's id, an ACP record's id), with anything that is not a plain name character replaced. */
export function sessionKey(cardId: string): string {
  const bare = cardId.replace(/^(?:codex|acp):/, '');
  const safe = bare.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_').slice(0, 200);
  return safe === '' || safe === INBOX_DIR ? `_${safe}` : safe;
}

export const artifactsRoot = (dataHome: string): string => path.join(dataHome, 'artifacts');

type ImageSize = { width: number; height: number };

interface StoredMedia {
  itemId?: string;
  sourceSlot?: number;
  id: string;
  kind: 'image' | 'video';
  name: string;
  /** Relative to the session's folder. */
  file: string;
  /** Where a copy was picked up from; null for a file the session saved in its folder itself. */
  source: string | null;
  mtimeMs: number;
  size: number;
  caption?: string;
  width?: number;
  height?: number;
}

interface SavedReport { itemId: string; from: string | null; manifest: WalkthroughManifest }

function readReports(value: unknown): SavedReport[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-24).flatMap(r => {
    if (typeof r?.itemId !== 'string') return [];
    const parsed = parseManifest(r.manifest);
    return parsed.ok ? [{ itemId: r.itemId, from: typeof r.from === 'string' ? r.from : null, manifest: parsed.manifest }] : [];
  });
}

interface Index {
  reports: SavedReport[];
  v: 1;
  sessionId: string;
  name: string;
  cwd: string | null;
  plan: PlanArtifact | null;
  tasks: TaskList | null;
  edits: CapturedEdit[];
  media: StoredMedia[];
  checkRuns: Captured['checkRuns'];
  checks: CheckItem[];
  version: string | null;
  answer: { text: string; at: number } | null;
  /** The folder a walkthrough.json was adopted from, when it was not written into the session's own. */
  manifestFrom: string | null;
  manifestOwner: { digest: string; itemId: string } | null;
  updatedAt: number;
}

interface Rec {
  sessionId: string;
  dir: string;
  index: Index;
  manifest: ManifestResult | null;
  comments: readonly CommentThread[];
  rev: number;
  saving: NodeJS.Timeout | null;
  /** One change to the record at a time. */
  busy: Promise<unknown>;
  /** Changes running or waiting: a record is only let go of when there are none. */
  pending: number;
}

/** What stays in memory for every session on the canvas: its counts, never its diffs or threads. */
interface Summary { counts: ArtifactCounts; queued: boolean }

/** Whole records kept in memory at once (the chats being read or looked at); the rest are on disk. */
const MAX_LOADED = 3;

export interface SessionMeta { cwd?: string | null; name?: string; startedAt?: number | null }

export interface ArtifactStoreOptions {
  /** <data home>/artifacts. */
  root: string;
  home?: string;
  now?: () => number;
  /** An image's dimensions from its metadata, or null. */
  imageSize?: (file: string) => ImageSize | null | Promise<ImageSize | null>;
  log?: (message: string) => void;
}

const hash = (s: string | Buffer): string => createHash('sha1').update(s).digest('hex').slice(0, 12);
const exists = (p: string): Promise<boolean> => fs.stat(p).then(() => true, () => false);

const emptyIndex = (sessionId: string): Index => ({
  v: 1, sessionId, name: '', cwd: null, plan: null, tasks: null, edits: [], media: [], checks: [], checkRuns: [], version: null, answer: null, manifestFrom: null, manifestOwner: null, reports: [], updatedAt: 0,
});

/** index.json as read: only what is well-formed is kept, never trusted whole. */
function readIndex(text: string, sessionId: string): Index {
  const base = emptyIndex(sessionId);
  let v: Record<string, unknown>;
  try { v = JSON.parse(text) as Record<string, unknown>; } catch { return base; }
  if (typeof v !== 'object' || v === null || v.v !== 1) return base;
  const s = (x: unknown): string | null => (typeof x === 'string' ? x : null);
  const n = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  const plan = v.plan as PlanArtifact | null;
  const tasks = v.tasks as TaskList | null;
  const answer = v.answer as Index['answer'];
  const owner = v.manifestOwner as Partial<NonNullable<Index['manifestOwner']>> | null;
  return {
    ...base,
    name: s(v.name) ?? '', cwd: s(v.cwd),
    plan: plan && typeof plan.markdown === 'string' && typeof plan.title === 'string' && ['plan-mode', 'message', 'todos'].includes(plan.source)
      ? { title: plan.title, markdown: plan.markdown, at: n(plan.at), source: plan.source } : null,
    tasks: tasks && Array.isArray(tasks.items)
      ? { at: n(tasks.at), items: tasks.items.filter((t) => t && typeof t.label === 'string' && ['pending', 'active', 'done'].includes(t.status)).map((t) => ({ label: t.label, status: t.status })) } : null,
    edits: Array.isArray(v.edits) ? (v.edits as CapturedEdit[]).filter((e) => e && typeof e.id === 'string' && typeof e.path === 'string' && typeof e.unified === 'string')
      .map((e) => ({ id: e.id, at: n(e.at), path: e.path, unified: e.unified, added: n(e.added), removed: n(e.removed) })) : [],
    media: Array.isArray(v.media) ? (v.media as StoredMedia[]).filter((m) => m && typeof m.id === 'string' && typeof m.file === 'string' && (m.kind === 'image' || m.kind === 'video')
      && !path.isAbsolute(m.file) && !m.file.split('/').includes('..'))
      .map((m) => ({ ...(typeof m.itemId === 'string' ? { itemId: m.itemId } : {}), ...(Number.isInteger(m.sourceSlot) ? { sourceSlot: m.sourceSlot } : {}), id: m.id, kind: m.kind, name: s(m.name) ?? path.basename(m.file), file: m.file, source: s(m.source), mtimeMs: n(m.mtimeMs), size: n(m.size),
        ...(typeof m.caption === 'string' ? { caption: m.caption } : {}), ...(m.width && m.height ? { width: n(m.width), height: n(m.height) } : {}) })) : [],
    checkRuns: Array.isArray(v.checkRuns) ? v.checkRuns.filter(c => c && typeof c.itemId === 'string' && typeof c.label === 'string' && ['pass', 'fail', 'skip'].includes(c.status)).slice(-200)
      .map(c => ({ itemId: c.itemId, label: c.label, status: c.status, ...(typeof c.detail === 'string' ? { detail: c.detail } : {}) })) : [],
    checks: Array.isArray(v.checks) ? (v.checks as CheckItem[]).filter((c) => c && typeof c.label === 'string' && ['pass', 'fail', 'skip'].includes(c.status))
      .map((c) => ({ label: c.label, status: c.status, ...(typeof c.detail === 'string' ? { detail: c.detail } : {}) })) : [],
    version: s(v.version),
    answer: answer && typeof answer.text === 'string' ? { text: answer.text, at: n(answer.at) } : null,
    reports: readReports(v.reports),
    manifestFrom: s(v.manifestFrom),
    manifestOwner: owner && typeof owner.digest === 'string' && typeof owner.itemId === 'string'
      ? { digest: owner.digest, itemId: owner.itemId } : null,
    updatedAt: n(v.updatedAt),
  };
}

/** An edit's diff from its first hunk on: the "--- a/x" and "+++ b/x" lines above it would read as
    a removed and an added line once several edits to a file are put one after another. */
function hunksOf(unified: string): string {
  const at = unified.search(/^@@ /m);
  return at <= 0 ? unified : unified.slice(at);
}

/** The edits as files: each file's hunks in the order they were made, its path as the owner reads it. */
export function changedFiles(edits: readonly CapturedEdit[], cwd: string | null): ChangedFile[] {
  const byPath = new Map<string, ChangedFile>();
  const root = cwd ? `${cwd.replace(/\/+$/, '')}/` : null;
  for (const e of [...edits].sort((a, b) => a.at - b.at)) {
    const shown = root && e.path.startsWith(root) ? e.path.slice(root.length) : e.path;
    const file = byPath.get(shown) ?? { path: shown, added: 0, removed: 0, unified: '', edits: 0 };
    file.added += e.added;
    file.removed += e.removed;
    file.edits += 1;
    const hunks = hunksOf(e.unified);
    if (file.unified.length + hunks.length <= MAX_FILE_DIFF) file.unified += hunks.endsWith('\n') || hunks === '' ? hunks : `${hunks}\n`;
    else file.truncated = true;
    byPath.set(shown, file);
  }
  return [...byPath.values()];
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export class ArtifactStore {
  readonly root: string;
  private readonly home: string;
  private readonly now: () => number;
  /** The few whole records in use, least recently used first (see MAX_LOADED). */
  private readonly recs = new Map<string, Rec>();
  private readonly loading = new Map<string, Promise<Rec>>();
  private readonly summaries = new Map<string, Summary>();
  private readonly listeners = new Set<() => void>();
  private telling: NodeJS.Timeout | null = null;
  /** What the last look at the snapshot saw of each session: nothing new means nothing to do. */
  private readonly seen = new Map<string, string>();
  private syncing: Promise<void> | null = null;
  private syncAgain: { sessions: readonly SessionView[]; runs: readonly RunView[] } | null = null;

  constructor(private readonly opts: ArtifactStoreOptions) {
    this.root = path.resolve(opts.root);
    this.home = opts.home ?? os.homedir();
    this.now = opts.now ?? Date.now;
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  /** A session's artifacts folder (it may not exist yet). */
  dirOf(sessionId: string): string {
    return path.join(this.root, sessionKey(sessionId));
  }

  // ── Reading ─────────────────────────────────────────────────────────────────────────────

  /** The counts of every session that has something, by card id. */
  counts(): Record<string, ArtifactCounts> {
    const out: Record<string, ArtifactCounts> = {};
    for (const [id, s] of this.summaries) if (hasArtifacts(s.counts)) out[id] = s.counts;
    return out;
  }

  private countsOf(rec: Rec): ArtifactCounts {
    const { index } = rec;
    const tasks = index.tasks && index.tasks.items.length > 0
      ? { done: index.tasks.items.filter((t) => t.status === 'done').length, total: index.tasks.items.length } : null;
    return {
      ...EMPTY_COUNTS,
      plan: index.plan !== null,
      tasks,
      files: new Set(index.edits.map((e) => e.path)).size,
      ...(!index.edits.length && rec.comments.some(t => t.anchor.kind === 'diff') && { hasDiffComments: true as const }),
      media: index.media.length,
      walkthrough: rec.index.reports.length > 0 || this.walkthroughOf(rec) !== null,
      open: rec.comments.filter((t) => !t.resolved && !isReviewDraft(t)).length,
      rev: rec.rev,
    };
  }

  /** The end-of-task summary: the session's own walkthrough.json when it wrote one, else what was
      captured (its evidence, the checks it ran, the version its answer names). A session with no
      evidence and no checks has no walkthrough. */
  private walkthroughOf(rec: Rec): Walkthrough | null {
    const { index, manifest } = rec;
    const captured = index.media.map((m) => m.id);
    if (manifest?.ok) {
      const from = index.manifestFrom ?? rec.dir;
      const named = manifest.manifest.media.flatMap((m) => {
        const found = this.mediaForManifest(rec, from, m.file);
        return found ? [found.id] : [];
      });
      return {
        title: manifest.manifest.title, itemId: manifest.manifest.itemId ?? index.manifestOwner?.itemId,
        ...(manifest.manifest.summary ? { summary: manifest.manifest.summary } : {}),
        ...(manifest.manifest.version ?? index.version ? { version: (manifest.manifest.version ?? index.version)! } : {}),
        checks: manifest.manifest.checks.length > 0 ? manifest.manifest.checks : index.checks,
        media: [...new Set([...named, ...captured])], listedMedia: named,
        source: 'manifest',
        at: index.updatedAt,
      };
    }
    if (index.media.length === 0 && index.checks.length === 0) return null;
    return {
      title: index.name || 'Walkthrough',
      ...(index.answer ? { summary: index.answer.text.length > 3000 ? `${index.answer.text.slice(0, 3000)}…` : index.answer.text } : {}),
      ...(index.version ? { version: index.version } : {}),
      checks: index.checks,
      media: captured,
      source: 'captured',
      at: index.updatedAt,
      ...(manifest && !manifest.ok ? { issues: manifest.issues } : {}),
    };
  }

  private mediaForManifest(rec: Rec, from: string, file: string): StoredMedia | undefined {
    const abs = path.resolve(from, file);
    return rec.index.media.find((m) => (m.source !== null ? path.resolve(m.source) === abs : path.resolve(rec.dir, m.file) === abs));
  }

  private mediaOf(rec: Rec): MediaArtifact[] {
    const manifest = rec.manifest?.ok ? rec.manifest.manifest : null;
    const from = rec.index.manifestFrom ?? rec.dir;
    const listed = new Map<string, WalkthroughManifest['media'][number]>();
    for (const report of rec.index.reports) {
      for (const entry of report.manifest.media) {
        const found = this.mediaForManifest(rec, report.from ?? rec.dir, entry.file);
        if (found) listed.set(found.id, { ...entry, itemId: entry.itemId ?? found.itemId ?? report.itemId });
      }
    }
    for (const entry of manifest?.media ?? []) {
      const found = this.mediaForManifest(rec, from, entry.file);
      if (found) listed.set(found.id, { ...entry, itemId: entry.itemId ?? found.itemId ?? listed.get(found.id)?.itemId });
    }
    return rec.index.media.map(m => {
      const entry = listed.get(m.id);
      // A nearly empty PNG compresses to a few bytes per hundred pixels. This only
      // changes the tile size: even a misclassified screenshot opens at full size.
      const compact = m.width && m.height && (Math.max(m.width, m.height) <= 128 ||
        (/\.png$/i.test(m.name) && m.size < m.width * m.height * 0.015));
      return {
        id: m.id, file: m.file, sourceSlot: m.sourceSlot, itemId: entry?.itemId ?? m.itemId, option: entry?.option, kind: m.kind, name: m.name, at: m.mtimeMs, from: m.source ?? 'saved',
        caption: entry?.caption ?? m.caption, check: entry?.check, listed: !!entry,
        ...(compact ? { compact: true } : {}),
        ...(m.width && m.height ? { width: m.width, height: m.height } : {}),
      };
    });
  }

  private view(rec: Rec, includeFiles: boolean): SessionArtifacts {
    return {
      sessionId: rec.sessionId, dir: rec.dir,
      plan: rec.index.plan, tasks: rec.index.tasks,
      files: includeFiles ? changedFiles(rec.index.edits, rec.index.cwd) : [],
      previousReports: rec.index.reports.filter(r => r.itemId !== (rec.manifest?.ok && (rec.manifest.manifest.itemId ?? rec.index.manifestOwner?.itemId))).map(r => ({
        itemId: r.itemId, title: r.manifest.title, summary: r.manifest.summary, checks: r.manifest.checks, version: r.manifest.version,
      })),
      checkRuns: rec.index.checkRuns, media: this.mediaOf(rec), walkthrough: this.walkthroughOf(rec),
      comments: [...rec.comments], rev: rec.rev,
    };
  }

  /** Everything kept for a session, read again from its folder first (a file it just saved shows). */
  async get(sessionId: string, meta: SessionMeta = {}, includeFiles = true): Promise<SessionArtifacts> {
    const rec = await this.rec(sessionId);
    await this.change(rec, async () => { this.applyMeta(rec, meta); await this.scanOwn(rec); });
    return this.view(rec, includeFiles);
  }

  /** The file behind one of a session's media, or null when it lists none by that id. */
  async mediaFile(sessionId: string, mediaId: string): Promise<{ file: string; media: MediaArtifact; mtimeMs: number } | null> {
    const rec = await this.rec(sessionId);
    const m = rec.index.media.find((x) => x.id === mediaId);
    if (!m) return null;
    const file = path.resolve(rec.dir, m.file);
    // Only a file inside the session's own folder is ever served.
    if (!file.startsWith(rec.dir + path.sep)) return null;
    // A previously indexed file or directory may have been replaced by a symlink.
    const root = await fs.realpath(this.opts.root);
    const actual = await fs.realpath(file).catch(() => null);
    if (actual !== path.join(root, path.relative(this.opts.root, file)) || mediaKind(actual) !== m.kind
      || !(await fs.stat(actual)).isFile()) return null;
    return { file: actual, mtimeMs: m.mtimeMs, media: this.mediaOf(rec).find(x => x.id === mediaId)! };
  }

  /** Where the app keeps its own files for a session (thumbnails, a comment's cropped region). */
  appDir(sessionId: string): string {
    return path.join(this.dirOf(sessionId), APP_DIR);
  }

  // ── Capturing ───────────────────────────────────────────────────────────────────────────

  /** A chat as it stands (opened here, or changed): what it says is merged into what is kept. */
  async ingestChat(sessionId: string, state: Pick<ChatState, 'items' | 'plan' | 'cwd'>, meta: SessionMeta = {}): Promise<void> {
    const rec = await this.rec(sessionId);
    const captured = captureChat(state);
    await this.change(rec, async () => {
      this.applyMeta(rec, { cwd: state.cwd || null, ...meta });
      this.merge(rec, captured);
      await this.collect(rec, [...captured.paths.map((p) => ({ src: p })), ...captured.media.map((m) => ({ src: m.src, label: m.label, itemId: m.itemId, sourceSlot: m.sourceSlot }))], meta.startedAt ?? null);
      await this.scanOwn(rec);
      // Join by the original path (or content id for inline bytes), never by arrival time.
      const sources = new Map<string, string | null>();
      for (const [src, id] of captured.pathItems) {
        const key = this.expand(src, rec.index.cwd);
        if (key) sources.set(key, id);
      }
      for (const [file, id] of captured.savedFiles) sources.set(file, id);
      const manifest = rec.manifest?.ok ? rec.manifest.manifest : null;
      if (manifest && !rec.index.manifestOwner) {
        const from = rec.index.manifestFrom;
        const file = path.join(from ?? rec.dir, MANIFEST_NAME);
        const declared = state.items.findLast(i => i.kind === 'tool' && i.status === 'done' &&
          i.name.includes('browser_walkthrough') && i.output?.includes(`Wrote the walkthrough "${manifest.title}"`) && i.output.includes(file));
        const itemId = manifest.itemId ?? declared?.id ?? (from ? sources.get(from) : undefined);
        if (itemId) {
          rec.index.manifestOwner = { digest: hash(JSON.stringify(manifest)), itemId };
          this.touch(rec);
        }
      }
      for (const m of rec.index.media) {
        const itemId = sources.get(m.source ?? path.join(rec.dir, m.file));
        if (!m.itemId && itemId) { m.itemId = itemId; this.touch(rec); }
      }
      if (this.keepReport(rec)) this.touch(rec);
      const linked = linkReplies(rec.comments, state.items);
      if (linked !== rec.comments) { rec.comments = linked; await this.saveComments(rec); this.touch(rec); }
    });
  }

  /** The sessions on the canvas, as of a snapshot: what the transcript reader saw each make to
      look at is kept, and a session whose state moved has its folder read again. Sessions with no
      folder and nothing new cost nothing. */
  syncSessions(sessions: readonly SessionView[], runs: readonly RunView[] = []): Promise<void> {
    // One pass at a time; snapshots that arrive meanwhile collapse into one more pass.
    if (this.syncing) { this.syncAgain = { sessions, runs }; return this.syncing; }
    const run = async (): Promise<void> => {
      let next: { sessions: readonly SessionView[]; runs: readonly RunView[] } | null = { sessions, runs };
      while (next) {
        const now = next;
        this.syncAgain = null;
        await this.syncOnce(now.sessions, now.runs).catch((err: unknown) => this.opts.log?.(`artifacts not synced: ${(err as Error).message}`));
        next = this.syncAgain;
      }
    };
    this.syncing = run().finally(() => { this.syncing = null; });
    return this.syncing;
  }

  private async syncOnce(sessions: readonly SessionView[], runs: readonly RunView[]): Promise<void> {
    for (const s of sessions) {
      const seen = `${s.state}:${s.stateSince}:${s.completedAt ?? ''}:${s.look?.map((l) => l.path ?? '').join('|') ?? ''}`;
      if (this.seen.get(s.id) === seen) continue;
      this.seen.set(s.id, seen);
      const look = (s.look ?? []).flatMap((l) => (l.path ? [{ src: l.path }] : []));
      // A session with nothing kept, nothing to look at and no folder of its own: nothing to load.
      if (!this.summaries.has(s.id) && look.length === 0 && !this.loading.has(s.id) && !(await exists(this.dirOf(s.id)))) continue;
      const rec = await this.rec(s.id);
      await this.change(rec, async () => {
        this.applyMeta(rec, { cwd: s.cwd || null, name: s.name, startedAt: s.startedAt });
        if (look.length > 0) await this.collect(rec, look, null);
        await this.scanOwn(rec);
      });
    }
    // Only a session with a comment still queued is read for this.
    for (const [id, summary] of [...this.summaries]) {
      if (!summary.queued) continue;
      const rec = await this.rec(id);
      await this.change(rec, async () => {
        const settled = settleDeliveries(rec.comments, runs, this.now());
        if (settled === rec.comments) return;
        rec.comments = settled;
        this.touch(rec);
        await this.saveComments(rec).catch((err: unknown) => this.opts.log?.(`comments not saved: ${(err as Error).message}`));
      });
    }
  }

  private applyMeta(rec: Rec, meta: SessionMeta): void {
    if (meta.cwd !== undefined && meta.cwd !== null && meta.cwd !== rec.index.cwd) { rec.index.cwd = meta.cwd; this.touch(rec); }
    if (meta.name && meta.name !== rec.index.name) { rec.index.name = meta.name; this.touch(rec); }
  }

  private merge(rec: Rec, c: Captured): void {
    const { index } = rec;
    let changed = false;
    if (c.plan && !sameJson(c.plan, index.plan)) {
      // A plan read from the to-dos never replaces one the session wrote out.
      if (!(c.plan.source === 'todos' && index.plan && index.plan.source !== 'todos')) { index.plan = c.plan; changed = true; }
    }
    if (c.tasks && !sameJson(c.tasks, index.tasks)) { index.tasks = c.tasks; changed = true; }
    if (c.edits.length > 0) {
      const byId = new Map(index.edits.map((e) => [e.id, e]));
      for (const e of c.edits) {
        const old = byId.get(e.id);
        if (!old || old.unified !== e.unified || old.path !== e.path) { byId.set(e.id, e); changed = true; }
      }
      if (changed) {
        let list = [...byId.values()].sort((a, b) => a.at - b.at).slice(-MAX_EDITS);
        // Past the cap the oldest hunks go; their counts stay.
        let bytes = list.reduce((sum, e) => sum + e.unified.length, 0);
        list = list.map((e) => {
          if (bytes <= MAX_EDIT_BYTES || e.unified === '') return e;
          bytes -= e.unified.length;
          return { ...e, unified: '' };
        });
        index.edits = list;
      }
    }
    if (c.checkRuns.length) {
      const runs = new Map(index.checkRuns.map(c => [c.itemId, c]));
      for (const run of c.checkRuns) runs.set(run.itemId, run);
      const next = [...runs.values()].slice(-200);
      if (!sameJson(next, index.checkRuns)) { index.checkRuns = next; changed = true; }
    }
    if (c.checks.length > 0 && !sameJson(c.checks, index.checks)) { index.checks = c.checks; changed = true; }
    if (c.version && c.version !== index.version) { index.version = c.version; changed = true; }
    if (c.answer && (!index.answer || c.answer.at >= index.answer.at) && !sameJson(c.answer, index.answer)) { index.answer = c.answer; changed = true; }
    if (changed) this.touch(rec);
  }

  private expand(p: string, cwd: string | null): string | null {
    let out = p;
    if (out.startsWith('file:///')) { try { out = decodeURIComponent(new URL(out).pathname); } catch { return null; } }
    if (out === '~' || out.startsWith('~/')) out = path.join(this.home, out.slice(1));
    if (!path.isAbsolute(out)) { if (!cwd || /^[a-z][\w+.-]*:/i.test(out)) return null; out = path.resolve(cwd, out); }
    return path.normalize(out);
  }

  /** Evidence named by the session: each existing image or video is kept (a copy, unless it is
      already in the session's folder), a folder that holds evidence is swept, and bytes a tool
      returned inline are written out. `since`: files older than the session are not its work. */
  private async collect(rec: Rec, candidates: readonly { src: string; label?: string; itemId?: string; sourceSlot?: number }[], since: number | null): Promise<void> {
    const attachments = `${path.sep}.agent-canvas${path.sep}attachments${path.sep}`;
    const seen = new Set<string>();
    for (const c of candidates) {
      if (rec.index.media.length >= MAX_MEDIA) break;
      if (c.src.startsWith('data:')) { await this.keepInline(rec, c.src, c.label, c.itemId, c.sourceSlot).catch(() => {}); continue; }
      if (/^https?:\/\//i.test(c.src)) continue;
      const p = this.expand(c.src, rec.index.cwd);
      if (p === null || seen.has(p) || p.includes(attachments)) continue;
      seen.add(p);
      // The app's own files, and copies already made, are not evidence again.
      if (p.startsWith(path.join(rec.dir, APP_DIR) + path.sep) || p === path.join(rec.dir, APP_DIR)) continue;
      const stat = await fs.stat(p).catch(() => null);
      if (!stat) continue;
      if (stat.isFile()) { await this.keepFile(rec, p, stat, since, c.label); continue; }
      if (!stat.isDirectory() || p === rec.dir || p.startsWith(rec.dir + path.sep)) continue;
      const inRoot = p.startsWith(this.root + path.sep);
      // Only a folder that says it holds evidence is swept (a command naming /tmp or a project folder is not one).
      if (!inRoot && !EVIDENCE_DIR.test(p.split(path.sep).slice(-2).join('/'))) continue;
      // Another session's own folder is that session's.
      if (inRoot && !p.startsWith(path.join(this.root, INBOX_DIR) + path.sep)) continue;
      await this.sweep(rec, p, since);
    }
  }

  private async sweep(rec: Rec, dir: string, since: number | null): Promise<void> {
    const files: string[] = [];
    const walk = async (d: string, depth: number): Promise<void> => {
      const entries = await fs.readdir(d, { withFileTypes: true }).catch(() => []);
      for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (files.length >= MAX_FOLDER_ENTRIES || e.name.startsWith('.')) continue;
        const full = path.join(d, e.name);
        if (e.isDirectory()) { if (depth < 2) await walk(full, depth + 1); } else if (e.isFile()) files.push(full);
      }
    };
    await walk(dir, 0);
    for (const file of files) {
      if (rec.index.media.length >= MAX_MEDIA) break;
      if (mediaKind(file) === null) continue;
      const stat = await fs.stat(file).catch(() => null);
      if (stat?.isFile()) await this.keepFile(rec, file, stat, since);
    }
    // A walkthrough.json in an evidence folder is the session's walkthrough, unless it wrote one into its own folder.
    const manifest = path.join(dir, MANIFEST_NAME);
    if (files.includes(manifest) && !(await exists(path.join(rec.dir, MANIFEST_NAME)))) {
      const stat = await fs.stat(manifest).catch(() => null);
      if (stat && stat.size <= MAX_MANIFEST_BYTES && (since === null || stat.mtimeMs >= since - SLACK_MS)) {
        const text = await fs.readFile(manifest, 'utf8').catch(() => null);
        if (text !== null) {
          await fs.mkdir(path.join(rec.dir, APP_DIR), { recursive: true, mode: 0o700 });
          await fs.writeFile(path.join(rec.dir, APP_DIR, MANIFEST_NAME), text, { mode: 0o600 });
          if (rec.index.manifestFrom !== dir) { rec.index.manifestFrom = dir; this.touch(rec); }
        }
      }
    }
  }

  private async keepFile(rec: Rec, file: string, stat: { size: number; mtimeMs: number }, since: number | null, label?: string): Promise<void> {
    const kind = mediaKind(file);
    if (kind === null || stat.size === 0 || stat.size > (kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES)) return;
    const own = file.startsWith(rec.dir + path.sep);
    if (own) return; // the session's own folder is read by scanOwn
    if (since !== null && stat.mtimeMs < since - SLACK_MS) return;
    const id = hash(file);
    const known = rec.index.media.find((m) => m.id === id);
    if (known && known.mtimeMs === stat.mtimeMs && known.size === stat.size) return;
    const name = path.basename(file);
    const rel = path.join(CAPTURED_DIR, `${id}-${name.replace(/[^A-Za-z0-9._-]/g, '_')}`);
    try {
      await fs.mkdir(path.join(rec.dir, CAPTURED_DIR), { recursive: true, mode: 0o700 });
      await fs.copyFile(file, path.join(rec.dir, rel));
      await fs.chmod(path.join(rec.dir, rel), 0o600).catch(() => {});
    } catch (err) {
      this.opts.log?.(`artifact not copied (${file}): ${(err as Error).message}`);
      return;
    }
    const size = kind === 'image' ? await this.opts.imageSize?.(path.join(rec.dir, rel)) ?? null : null;
    const entry: StoredMedia = { id, kind, name, file: rel, source: file, mtimeMs: stat.mtimeMs, size: stat.size, ...(label && label !== name && !/^(image|video)$/i.test(label) ? { caption: label } : {}), ...(size ?? {}) };
    rec.index.media = known ? rec.index.media.map((m) => (m.id === id ? entry : m)) : [...rec.index.media, entry];
    this.touch(rec);
  }

  private async keepInline(rec: Rec, dataUrl: string, label?: string, itemId?: string, sourceSlot?: number): Promise<void> {
    const m = /^data:(image\/(?:png|jpeg|gif|webp)|video\/(?:mp4|webm));base64,(.*)$/is.exec(dataUrl);
    if (!m || m[2]!.length > MAX_INLINE_BYTES * 1.4) return;
    const bytes = Buffer.from(m[2]!, 'base64');
    if (bytes.length === 0 || bytes.length > MAX_INLINE_BYTES) return;
    const id = hash(bytes);
    const existing = rec.index.media.find(x => x.id === id);
    if (existing) {
      // Older captures kept the tool ID without the slot. Backfill only for the
      // same item and identical bytes, never from another use of this image.
      const missingSlot = existing.itemId === itemId && existing.sourceSlot === undefined && sourceSlot !== undefined;
      if (itemId && (!existing.itemId || missingSlot)) {
        existing.itemId = itemId;
        existing.sourceSlot = sourceSlot;
        this.touch(rec);
      }
      return;
    }
    const ext = m[1]!.split('/')[1]!.replace('jpeg', 'jpg');
    const kind = m[1]!.startsWith('video/') ? 'video' : 'image';
    const n = rec.index.media.filter((x) => x.file.includes('inline-')).length + 1;
    const rel = path.join(CAPTURED_DIR, `inline-${id}.${ext}`);
    await fs.mkdir(path.join(rec.dir, CAPTURED_DIR), { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(rec.dir, rel), bytes, { mode: 0o600 });
    const size = kind === 'image' ? await this.opts.imageSize?.(path.join(rec.dir, rel)) ?? null : null;
    rec.index.media = [...rec.index.media, { id, kind, name: `${kind === 'video' ? 'Recording' : 'Screenshot'} ${n}.${ext}`, file: rel, itemId, sourceSlot, source: null, mtimeMs: this.now(), size: bytes.length,
      ...(label && !/^(image|video|\[image\])$/i.test(label) ? { caption: label } : {}), ...(size ?? {}) }];
    this.touch(rec);
  }

  /** walkthrough.json can be replaced on the next turn. Keep bounded, identified declarations
      alongside the existing index; repeated scans of one declaration update the same record. */
  private keepReport(rec: Rec): boolean {
    if (!rec.manifest?.ok) return false;
    const manifest = rec.manifest.manifest;
    const itemId = manifest.itemId ?? rec.index.manifestOwner?.itemId;
    if (!itemId) return false;
    const report = { itemId, from: rec.index.manifestFrom, manifest };
    const old = rec.index.reports.find(r => r.itemId === itemId);
    if (old && sameJson(old, report)) return false;
    rec.index.reports = [...rec.index.reports.filter(r => r.itemId !== itemId), report].slice(-24);
    return true;
  }

  /** The session's own folder: the media it saved there itself, and its walkthrough.json. */
  private async scanOwn(rec: Rec): Promise<void> {
    const found: { rel: string; size: number; mtimeMs: number }[] = [];
    const walk = async (d: string, depth: number): Promise<void> => {
      const entries = await fs.readdir(d, { withFileTypes: true }).catch(() => []);
      for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (found.length >= MAX_FOLDER_ENTRIES || e.name.startsWith('.')) continue;
        const full = path.join(d, e.name);
        if (e.isDirectory()) { if (depth < 2 && !(depth === 0 && e.name === CAPTURED_DIR)) await walk(full, depth + 1); continue; }
        if (!e.isFile() || mediaKind(e.name) === null) continue;
        const stat = await fs.stat(full).catch(() => null);
        if (stat && stat.size > 0 && stat.size <= (mediaKind(e.name) === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES)) found.push({ rel: path.relative(rec.dir, full), size: stat.size, mtimeMs: stat.mtimeMs });
      }
    };
    await walk(rec.dir, 0);
    let changed = false;
    const own = new Map(found.map((f) => [f.rel, f]));
    // A file the session removed from its folder is gone; a copy the app made stays while its file does.
    const kept: StoredMedia[] = [];
    for (const m of rec.index.media) {
      const isOwn = !m.file.startsWith(CAPTURED_DIR + path.sep);
      if (isOwn ? own.has(m.file) : await exists(path.join(rec.dir, m.file))) kept.push(m);
      else changed = true;
    }
    for (const f of found) {
      const id = hash(`saved:${f.rel}`);
      const at = kept.findIndex((m) => m.id === id);
      if (at !== -1 && kept[at]!.mtimeMs === f.mtimeMs && kept[at]!.size === f.size) continue;
      if (at === -1 && kept.length >= MAX_MEDIA) continue;
      const kind = mediaKind(f.rel)!;
      const size = kind === 'image' ? await this.opts.imageSize?.(path.join(rec.dir, f.rel)) ?? null : null;
      const entry: StoredMedia = { id, kind, name: path.basename(f.rel), file: f.rel, source: null, mtimeMs: f.mtimeMs, size: f.size, ...(size ?? {}) };
      if (at === -1) kept.push(entry); else kept[at] = entry;
      changed = true;
    }
    if (changed) rec.index.media = kept;

    // walkthrough.json: the session's own first, else one adopted from an evidence folder.
    const ownManifest = path.join(rec.dir, MANIFEST_NAME);
    const adopted = path.join(rec.dir, APP_DIR, MANIFEST_NAME);
    let text: string | null = null;
    let from: string | null = null;
    for (const [file, origin] of [[ownManifest, null], [adopted, rec.index.manifestFrom]] as const) {
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile() || stat.size > MAX_MANIFEST_BYTES) continue;
      text = await fs.readFile(file, 'utf8').catch(() => null);
      from = origin;
      if (text !== null) break;
    }
    const manifest = text === null ? null : readManifest(text);
    if (rec.index.manifestOwner && (!manifest?.ok || rec.index.manifestOwner.digest !== hash(JSON.stringify(manifest.manifest)))) {
      rec.index.manifestOwner = null;
      changed = true;
    }
    if (!sameJson(manifest, rec.manifest)) { rec.manifest = manifest; changed = true; }
    if (text !== null && from === null && rec.index.manifestFrom !== null) { rec.index.manifestFrom = null; changed = true; }
    if (this.keepReport(rec)) changed = true;
    if (changed) this.touch(rec);
  }

  // ── Comments ────────────────────────────────────────────────────────────────────────────

  /** A new thread with the owner's first message, or (with `thread`) another message in one. */
  async addComment(sessionId: string, text: string, where: { anchor: CommentAnchor; draft?: boolean } | { thread: string }): Promise<{ thread: CommentThread; message: CommentMessage; followUp: boolean }> {
    const rec = await this.rec(sessionId);
    return this.change(rec, async () => {
      const at = this.now();
      const message: CommentMessage = { id: `m-${at.toString(36)}-${hash(text + at).slice(0, 4)}`, by: 'owner', text, at };
      let thread: CommentThread;
      let followUp = false;
      if ('thread' in where) {
        const old = rec.comments.find((t) => t.id === where.thread);
        if (!old) throw new Error('That comment thread is gone.');
        if (isReviewDraft(old)) throw new Error('Send the review before replying to this comment.');
        // A follow-up reopens a resolved thread: there is something new to settle.
        thread = { ...old, resolved: false, messages: [...old.messages, message] };
        followUp = true;
      } else {
        if (rec.comments.length >= MAX_THREADS) throw new Error('This session has too many comment threads; remove some resolved ones first.');
        if (where.draft) {
          if (where.anchor.kind !== 'diff') throw new Error('Only diff comments can be added to a review.');
          message.delivery = { state: 'draft' };
        }
        thread = { id: newCommentId(new Set(rec.comments.map((t) => t.id))), anchor: where.anchor, resolved: false, createdAt: at, messages: [message] };
      }
      await this.commitComments(rec, followUp ? rec.comments.map(t => t.id === thread.id ? thread : t) : [...rec.comments, thread]);
      return { thread, message, followUp };
    });
  }

  private async commitComments(rec: Rec, next: CommentThread[]): Promise<void> {
    // Publish the new state only after its complete file was atomically replaced.
    await this.saveComments(rec, next);
    rec.comments = next;
    this.touch(rec);
  }

  async editReviewDraft(sessionId: string, id: string, text: string | null): Promise<CommentThread[]> {
    const rec = await this.rec(sessionId);
    return this.change(rec, async () => {
      const thread = rec.comments.find(t => t.id === id);
      if (!thread || !isReviewDraft(thread)) throw new Error('That comment is no longer a review draft.');
      const next = text === null ? rec.comments.filter(t => t.id !== id) : rec.comments.map(t =>
        t.id === id ? { ...t, messages: [{ ...t.messages[0]!, text }] } : t);
      await this.commitComments(rec, next);
      return next;
    });
  }

  async sendReview(sessionId: string, selection: ReviewSelection[], deliver: (prompt: string) => Promise<Delivered>) {
    const ids = new Set(selection.map(entry => entry.id));
    if (!ids.size || ids.size !== selection.length || ids.size > MAX_THREADS) throw new Error('Choose distinct review comments.');
    const rec = await this.rec(sessionId);
    const prompt = await this.change(rec, async () => {
      const byId = new Map(rec.comments.map(t => [t.id, t]));
      const parts = selection.map(({ id, text }) => {
        const thread = byId.get(id);
        if (!thread || !isReviewDraft(thread) || thread.messages[0]!.text !== text) {
          throw new Error('The review changed. Check the remaining drafts before sending.');
        }
        return steeringMessage(thread, text);
      });
      const body = ['Please address these diff comments together.', ...parts].join('\n\n');
      if (body.length > MAX_PROMPT) throw new Error('This review is too long to send. Shorten or remove a draft.');
      const at = this.now();
      // Claim all drafts before crossing the provider boundary. After a crash an uncertain send
      // remains visible and a repeated click cannot send the same batch a second time.
      await this.commitComments(rec, rec.comments.map(t => ids.has(t.id)
        ? { ...t, messages: [{ ...t.messages[0]!, at, delivery: { state: 'unconfirmed' } }] } : t));
      return body;
    });
    const { delivery, note } = await deliver(prompt);
    // The record may have been evicted while the provider was answering.
    const current = await this.rec(sessionId);
    return this.change(current, async () => {
      const comments = current.comments.map(t => {
        if (!ids.has(t.id)) return t;
        const [first, ...replies] = t.messages;
        // The conversation itself may confirm delivery even if its acknowledgment failed.
        if (!first || (delivery.state === 'failed' && first.delivery?.state === 'sent')) return t;
        return { ...t, messages: [{ ...first, delivery }, ...replies] };
      });
      await this.commitComments(current, comments);
      return { comments, note, delivery };
    });
  }

  /** How a comment's message went (sent, steered, queued, failed). */
  async setDelivery(sessionId: string, threadId: string, messageId: string, delivery: Delivery): Promise<CommentThread | null> {
    const rec = await this.rec(sessionId);
    return this.change(rec, async () => {
      let out: CommentThread | null = null;
      rec.comments = rec.comments.map((t) => {
        if (t.id !== threadId) return t;
        out = { ...t, messages: t.messages.map((m) => (m.id === messageId ? { ...m, delivery } : m)) };
        return out;
      });
      await this.saveComments(rec);
      this.touch(rec);
      return out;
    });
  }

  async setResolved(sessionId: string, threadId: string, resolved: boolean): Promise<CommentThread[]> {
    const rec = await this.rec(sessionId);
    return this.change(rec, async () => {
      rec.comments = rec.comments.map((t) => (t.id === threadId ? { ...t, resolved } : t));
      await this.saveComments(rec);
      this.touch(rec);
      return [...rec.comments];
    });
  }

  async removeThread(sessionId: string, threadId: string): Promise<CommentThread[]> {
    const rec = await this.rec(sessionId);
    return this.change(rec, async () => {
      rec.comments = rec.comments.filter((t) => t.id !== threadId);
      await this.saveComments(rec);
      await fs.rm(path.join(rec.dir, APP_DIR, 'crops', `${threadId}.png`), { force: true }).catch(() => {});
      this.touch(rec);
      return [...rec.comments];
    });
  }

  async comments(sessionId: string): Promise<CommentThread[]> {
    return [...(await this.rec(sessionId)).comments];
  }

  // ── Keeping ─────────────────────────────────────────────────────────────────────────────

  /** Start of a run: clears inbox folders nothing adopted for two weeks. What earlier runs kept
      for a session is read when that session is on the canvas (syncSessions), not before. */
  async load(): Promise<void> {
    await this.sweepInbox(path.join(this.root, INBOX_DIR));
  }

  private async sweepInbox(inbox: string): Promise<void> {
    const entries = await fs.readdir(inbox, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const full = path.join(inbox, e.name);
      const stat = await fs.stat(full).catch(() => null);
      if (stat && this.now() - stat.mtimeMs > INBOX_KEEP_MS) await fs.rm(full, { recursive: true, force: true }).catch(() => {});
    }
  }

  private rec(sessionId: string): Promise<Rec> {
    const known = this.recs.get(sessionId);
    if (known) {
      // Most recently used last.
      this.recs.delete(sessionId);
      this.recs.set(sessionId, known);
      return Promise.resolve(known);
    }
    let loading = this.loading.get(sessionId);
    if (!loading) {
      loading = this.read(sessionId).then((rec) => {
        this.recs.set(sessionId, rec);
        this.loading.delete(sessionId);
        this.summarise(rec);
        return rec;
      }, (err: unknown) => { this.loading.delete(sessionId); throw err; });
      this.loading.set(sessionId, loading);
    }
    return loading;
  }

  private summarise(rec: Rec): void {
    this.summaries.set(rec.sessionId, {
      counts: this.countsOf(rec),
      queued: rec.comments.some((t) => t.messages.some((m) => m.delivery?.state === 'queued')),
    });
  }

  /** Lets go of the records used least recently, each written first. A session's diffs, plan and
      comment threads are in memory only while it is being read or looked at; its counts stay. */
  private trim(): void {
    if (this.recs.size <= MAX_LOADED) return;
    let over = this.recs.size - MAX_LOADED;
    for (const rec of [...this.recs.values()]) {
      if (over <= 0) break;
      if (rec.pending > 0) continue;
      over--;
      const dirty = rec.saving !== null;
      if (rec.saving !== null) { clearTimeout(rec.saving); rec.saving = null; }
      const drop = () => { if (rec.pending === 0 && rec.saving === null && this.recs.get(rec.sessionId) === rec) this.recs.delete(rec.sessionId); };
      if (!dirty) { drop(); continue; }
      rec.pending++;
      void this.saveIndex(rec).catch((err: unknown) => this.opts.log?.(`artifacts not saved: ${(err as Error).message}`)).finally(() => { rec.pending--; drop(); });
    }
  }

  private async read(sessionId: string): Promise<Rec> {
    const dir = this.dirOf(sessionId);
    const [indexText, commentsText] = await Promise.all([
      fs.readFile(path.join(dir, APP_DIR, 'index.json'), 'utf8').catch(() => null),
      fs.readFile(path.join(dir, APP_DIR, 'comments.json'), 'utf8').catch(() => null),
    ]);
    let comments: CommentThread[] = [];
    if (commentsText !== null) { try { comments = parseThreads((JSON.parse(commentsText) as { threads?: unknown }).threads); } catch { /* damaged: start empty */ } }
    const rec: Rec = {
      sessionId, dir, index: indexText === null ? emptyIndex(sessionId) : readIndex(indexText, sessionId),
      // The count of changes carries on from what the page last heard, so a reread is never mistaken for old news.
      manifest: null, comments, rev: (this.summaries.get(sessionId)?.counts.rev ?? 0) + 1, saving: null, busy: Promise.resolve(), pending: 0,
    };
    if (indexText !== null || commentsText !== null || await exists(dir)) await this.scanOwn(rec).catch(() => {});
    return rec;
  }

  /** Runs one change to a record after the ones before it. */
  private change<T>(rec: Rec, fn: () => Promise<T>): Promise<T> {
    rec.pending++;
    const run = rec.busy.then(fn, fn).finally(() => { rec.pending--; this.trim(); });
    rec.busy = run.catch(() => {});
    return run;
  }

  private touch(rec: Rec): void {
    rec.rev++;
    rec.index.updatedAt = this.now();
    this.summarise(rec);
    if (rec.saving === null) {
      rec.saving = setTimeout(() => {
        rec.saving = null;
        void this.saveIndex(rec).catch((err: unknown) => this.opts.log?.(`artifacts not saved: ${(err as Error).message}`));
      }, SAVE_MS);
      rec.saving.unref?.();
    }
    this.tell();
  }

  private tell(): void {
    if (this.telling !== null) return;
    this.telling = setTimeout(() => { this.telling = null; for (const cb of [...this.listeners]) cb(); }, 30);
    this.telling.unref?.();
  }

  private async write(file: string, text: string): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, text, { mode: 0o600 });
    await fs.rename(tmp, file);
  }

  private async saveIndex(rec: Rec): Promise<void> {
    // Nothing kept for the session: no folder is made for it.
    const c = this.countsOf(rec);
    if (!hasArtifacts(c) && !(await exists(rec.dir))) return;
    await this.write(path.join(rec.dir, APP_DIR, 'index.json'), JSON.stringify(rec.index));
  }

  private async saveComments(rec: Rec, threads = rec.comments): Promise<void> {
    await this.write(path.join(rec.dir, APP_DIR, 'comments.json'), JSON.stringify({ v: 1, threads }, null, 1));
    // The folder now exists: its index names the session, so the comments are found on the next launch.
    await this.saveIndex(rec);
  }

  /** How many sessions are held whole right now (tests). */
  loaded(): number { return this.recs.size; }

  /** Writes what is still waiting (tests, and the end of a run). */
  async flush(): Promise<void> {
    for (const rec of this.recs.values()) {
      if (rec.saving !== null) { clearTimeout(rec.saving); rec.saving = null; }
      await rec.busy;
      await this.saveIndex(rec).catch(() => {});
    }
  }
}
