// A session's artifacts: what its work left to read and check, beside the conversation itself.
// Plan (its implementation plan), Task list (its to-dos, live), Diff (the files it changed) and
// Walkthrough (the end-of-task summary: screenshots, recordings, the version installed and a
// pass/fail list), with the owner's comments anchored on any of them. The main process keeps
// them (server/artifacts, under <data home>/artifacts/<session id>/, see AGENTS.md "Artifacts");
// the page draws them (web/src/artifacts). Pure, and safe for the sandboxed preload: no `node:`
// imports.

export type ArtifactTab = 'plan' | 'tasks' | 'diff' | 'walkthrough';
export const ARTIFACT_TABS: readonly ArtifactTab[] = ['plan', 'tasks', 'diff', 'walkthrough'];
export const TAB_LABEL: Record<ArtifactTab, string> = { plan: 'Plan', tasks: 'Tasks', diff: 'Diff', walkthrough: 'Walkthrough' };

/** Where the plan came from: plan mode's own output, a message that lays a plan out, or the to-do list. */
export interface PlanArtifact { title: string; markdown: string; at: number; source: 'plan-mode' | 'message' | 'todos' }

export interface TaskItem { label: string; status: 'pending' | 'active' | 'done' }
export interface TaskList { items: TaskItem[]; at: number }

/** One file the session changed: every edit it made to it, oldest first, as unified hunks. */
export interface ChangedFile {
  /** As the owner reads it: relative to the session's folder when it lies inside. */
  path: string;
  added: number;
  removed: number;
  unified: string;
  /** How many edits the hunks come from. */
  edits: number;
  /** The hunks were cut at the size cap (the counts are still whole). */
  truncated?: boolean;
}

/** A screenshot or recording kept for the session. `id` is stable for a file, so comments stay on it. */
export interface EvidenceOption { requestId: string; questionId: string; label: string }
export interface MediaArtifact {
  /** Stable transcript item that supplied this file, when known. */
  itemId?: string;
  sourceSlot?: number;
  /** Path of the kept original relative to the session artifacts folder. */
  file?: string;
  option?: EvidenceOption;
  id: string;
  kind: 'image' | 'video';
  name: string;
  caption?: string;
  /** Explicitly named in the manifest, including entries without captions. */
  listed?: boolean;
  check?: string;
  /** A small crop or sparsely filled lossless screenshot; keep it available in a compact tile. */
  compact?: boolean;
  /** When the file was written (epoch ms). */
  at: number;
  /** 'saved': the session wrote it into its own artifacts folder; else the path it was picked up from. */
  from: string;
  width?: number;
  height?: number;
}

export type CheckStatus = 'pass' | 'fail' | 'skip';
export interface CheckItem { label: string; status: CheckStatus; detail?: string }

export interface Walkthrough {
  listedMedia?: string[];
  itemId?: string;
  title: string;
  /** Markdown, drawn through the chat's sanitising renderer. */
  summary?: string;
  /** The version installed, when the session (or its answer) says. */
  version?: string;
  checks: CheckItem[];
  /** Media ids, in the order to show them. */
  media: string[];
  /** 'manifest': the session wrote walkthrough.json; 'captured': put together from what it did. */
  source: 'manifest' | 'captured';
  at: number;
  /** What was wrong with a walkthrough.json that could not be read whole. */
  issues?: string;
}

// ── Comments ────────────────────────────────────────────────────────────────────────────────

/** Part of an image, as fractions of its width and height (0..1), from its top-left corner. */
export interface Region { x: number; y: number; w: number; h: number }
/** One line of a diff as it was when commented: its sign, its number (new, or old when removed) and text. */
export interface DiffQuote { sign: ' ' | '+' | '-'; no: number | null; text: string }

export type CommentAnchor =
  /** Selected text in the plan or in the walkthrough's summary, with a little of what surrounds it. */
  | { kind: 'text'; where: 'plan' | 'walkthrough'; quote: string; before?: string; after?: string }
  /** A line, or a run of lines, in one file's diff. */
  | { kind: 'diff'; file: string; lines: DiffQuote[] }
  /** A screenshot or recording: all of it, or a box drawn over it; `time`: seconds into a recording. */
  | { kind: 'media'; media: string; name: string; region: Region | null; time?: number };

/** How a comment reached the session: sent as a new turn, sent into its running turn, waiting in
    the session's queue (`run`: the queued run), not sent, or taken back from the queue. */
export interface Delivery { state: 'draft' | 'unconfirmed' | 'sent' | 'steered' | 'queued' | 'failed' | 'cancelled'; run?: string; error?: string }

export interface CommentMessage {
  id: string;
  by: 'owner' | 'session';
  text: string;
  at: number;
  /** Owner's messages: how it reached the session. */
  delivery?: Delivery;
  /** Session's replies: the chat item the words come from. */
  item?: string;
}

export interface CommentThread {
  id: string;
  anchor: CommentAnchor;
  resolved: boolean;
  createdAt: number;
  messages: CommentMessage[];
}

/** Comment ids as the session sees and repeats them: "c-" and six letters or digits. */
export const COMMENT_ID = /\bc-[a-z0-9]{6}\b/g;
export const isCommentId = (v: unknown): v is string => typeof v === 'string' && /^c-[a-z0-9]{6}$/.test(v);

export const isReviewDraft = (thread: CommentThread): boolean =>
  thread.anchor.kind === 'diff' && thread.messages[0]?.delivery?.state === 'draft';

export interface ReviewSelection { id: string; text: string }

export const MAX_COMMENT = 4000;
export const MAX_QUOTE = 2000;
export const MAX_DIFF_QUOTE_LINES = 60;

// ── What the page asks for ──────────────────────────────────────────────────────────────────

/** What a card's strip shows; absent from the list when a session has nothing. */
export interface ArtifactCounts {
  plan: boolean;
  tasks: { done: number; total: number } | null;
  /** Files changed. */
  files: number;
  /** A kept diff comment can outlive the last captured file. */
  hasDiffComments?: true;
  /** Screenshots and recordings. */
  media: number;
  walkthrough: boolean;
  /** Unresolved comment threads. */
  open: number;
  /** Changes with every change to the session's artifacts: an open viewer reads them again. */
  rev: number;
}

export const EMPTY_COUNTS: ArtifactCounts = { plan: false, tasks: null, files: 0, media: 0, walkthrough: false, open: 0, rev: 0 };

export const hasArtifacts = (c: ArtifactCounts | undefined | null): c is ArtifactCounts =>
  !!c && (c.plan || c.tasks !== null || c.files > 0 || c.hasDiffComments || c.media > 0 || c.walkthrough || c.open > 0);

/** Which of the tabs have something. */
export function tabsOf(c: ArtifactCounts | undefined | null): ArtifactTab[] {
  if (!c) return [];
  return ARTIFACT_TABS.filter((t) => (t === 'plan' ? c.plan : t === 'tasks' ? c.tasks !== null : t === 'diff' ? c.files > 0 || c.hasDiffComments : c.walkthrough));
}

/** The tab a "To look at" session opens on: its walkthrough when it has one, else whatever exists
    (a session with nothing to show never claims a walkthrough), else null. */
export function lookTab(c: ArtifactCounts | undefined | null): ArtifactTab | null {
  const tabs = tabsOf(c);
  if (tabs.includes('walkthrough')) return 'walkthrough';
  return tabs.includes('diff') ? 'diff' : tabs[0] ?? null;
}

export interface SessionArtifacts {
  sessionId: string;
  /** The session's artifacts folder on disk; null when nothing is kept on disk (the demo). */
  dir: string | null;
  plan: PlanArtifact | null;
  tasks: TaskList | null;
  previousReports?: (Pick<Walkthrough, 'title' | 'summary' | 'version' | 'checks'> & { itemId: string })[];
  checkRuns?: (CheckItem & { itemId: string })[];
  files: ChangedFile[];
  media: MediaArtifact[];
  walkthrough: Walkthrough | null;
  comments: CommentThread[];
  rev: number;
}

/** A new thread (`anchor`), or another message in one (`thread`). */
export interface CommentRequest { sessionId: string; text: string; anchor?: CommentAnchor; thread?: string; draft?: boolean }
export interface CommentResult {
  thread: CommentThread;
  comments: CommentThread[];
  /** One line for the owner: "Sent into its running turn", "Queued: goes out when its turn ends". */
  note: string;
}

/** `window.canvasArtifacts` (electron/preload.cts, electron/artifacts.ts). */
export interface MediaMenuPoint { x: number; y: number }

export interface ArtifactsBridge {
  /** Every session's counts: the current ones at once, then each change. */
  onCounts(cb: (counts: Record<string, ArtifactCounts>) => void): () => void;
  get(sessionId: string, includeFiles?: boolean): Promise<SessionArtifacts>;
  /** Keeps the comment and sends it to the session as steering, quoting its anchor. */
  comment(req: CommentRequest): Promise<CommentResult>;
  editReviewDraft(sessionId: string, thread: string, text: string | null): Promise<CommentThread[]>;
  sendReview(sessionId: string, selection: ReviewSelection[]): Promise<Pick<CommentResult, 'comments' | 'note'>>;
  resolve(sessionId: string, thread: string, resolved: boolean): Promise<CommentThread[]>;
  remove(sessionId: string, thread: string): Promise<CommentThread[]>;
  /** Shows the session's artifacts folder, or one of its media files, in Finder. */
  menu(sessionId: string, media: string, point: MediaMenuPoint, frame?: MediaMenuPoint): Promise<void>;
  reveal(sessionId: string, media?: string): Promise<void>;
}

export const ARTIFACT_CHANNELS = {
  counts: 'artifacts:counts',
  get: 'artifacts:get',
  comment: 'artifacts:comment',
  editReviewDraft: 'artifacts:edit-review-draft',
  sendReview: 'artifacts:send-review',
  resolve: 'artifacts:resolve',
  remove: 'artifacts:remove',
  reveal: 'artifacts:reveal',
  menu: 'artifacts:media-menu',
} as const;

/** The address the page draws a kept screenshot or recording from (main serves only what the
    session's artifacts list). `at` makes a rewritten file a new address, so thumbnails cache. */
export function artifactMediaUrl(sessionId: string, media: Pick<MediaArtifact, 'id' | 'at'>, size: 'thumb' | 'full'): string {
  return `canvas-media://artifact/?${new URLSearchParams({ session: sessionId, media: media.id, size, v: String(Math.round(media.at)) })}`;
}

// ── Anchors ─────────────────────────────────────────────────────────────────────────────────

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** A dragged box as a region: any corner order, clipped to the image; null when it is too small
    to mean a region (a click). */
export function regionOf(a: { x: number; y: number }, b: { x: number; y: number }, min = 0.01): Region | null {
  const x = clamp01(Math.min(a.x, b.x));
  const y = clamp01(Math.min(a.y, b.y));
  const w = clamp01(Math.max(a.x, b.x)) - x;
  const h = clamp01(Math.max(a.y, b.y)) - y;
  return w < min || h < min ? null : { x: round4(x), y: round4(y), w: round4(w), h: round4(h) };
}
const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

export const isRegion = (v: unknown): v is Region => {
  const r = v as Region | null;
  return !!r && [r.x, r.y, r.w, r.h].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1) && r.w > 0 && r.h > 0 && r.x + r.w <= 1.0001 && r.y + r.h <= 1.0001;
};

const pct = (n: number): number => Math.round(n * 100);

/** A region in words, for the message: percentages, and pixels when the image's size is known. */
export function describeRegion(r: Region, size?: { width: number; height: number } | null): string {
  const part = `x ${pct(r.x)}–${pct(r.x + r.w)}%, y ${pct(r.y)}–${pct(r.y + r.h)}% of the image (from its top-left corner)`;
  if (!size) return part;
  const px = (n: number, of: number) => Math.round(n * of);
  return `${part}; in pixels (${px(r.x, size.width)}, ${px(r.y, size.height)}) to (${px(r.x + r.w, size.width)}, ${px(r.y + r.h, size.height)}) of ${size.width}×${size.height}`;
}

const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Where a quoted selection sits in a text now: by its words, whitespace aside. The context kept
    with the anchor picks between several matches. -1: the text no longer has it (outdated). */
export function findQuote(text: string, anchor: { quote: string; before?: string; after?: string }): number {
  const hay = collapse(text);
  const needle = collapse(anchor.quote);
  if (needle === '') return -1;
  const hits: number[] = [];
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) hits.push(i);
  if (hits.length <= 1) return hits[0] ?? -1;
  const before = collapse(anchor.before ?? '');
  const after = collapse(anchor.after ?? '');
  const score = (i: number): number =>
    (before !== '' && hay.slice(0, i).trimEnd().endsWith(before) ? 2 : 0) + (after !== '' && hay.slice(i + needle.length).trimStart().startsWith(after) ? 1 : 0);
  return hits.reduce((best, i) => (score(i) > score(best) ? i : best), hits[0]!);
}

/** A text anchor from a selection inside `text`: the quote and up to 40 characters either side. */
export function textAnchor(where: 'plan' | 'walkthrough', text: string, selected: string): Extract<CommentAnchor, { kind: 'text' }> | null {
  const quote = collapse(selected).slice(0, MAX_QUOTE);
  if (quote === '') return null;
  const hay = collapse(text);
  const at = hay.indexOf(quote);
  if (at === -1) return { kind: 'text', where, quote };
  const before = hay.slice(Math.max(0, at - 40), at).trim();
  const after = hay.slice(at + quote.length, at + quote.length + 40).trim();
  return { kind: 'text', where, quote, ...(before ? { before } : {}), ...(after ? { after } : {}) };
}

/** A unified diff's lines as comments quote them (the page's DiffView numbers them the same way). */
export function diffQuotes(unified: string): (DiffQuote | null)[] {
  const out: (DiffQuote | null)[] = [];
  let oldNo = 1;
  let newNo = 1;
  let inHunk = false;
  for (const line of unified.replace(/\r\n?/g, '\n').split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { oldNo = Number(hunk[1]); newNo = Number(hunk[2]); inHunk = true; out.push(null); continue; }
    if (!inHunk || line.startsWith('\\')) continue;
    if (line.startsWith('+')) out.push({ sign: '+', no: newNo++, text: line.slice(1) });
    else if (line.startsWith('-')) out.push({ sign: '-', no: oldNo++, text: line.slice(1) });
    else if (line.startsWith(' ')) { out.push({ sign: ' ', no: newNo++, text: line.slice(1) }); oldNo++; }
  }
  return out;
}

/** Where a commented run of lines sits in a file's diff now: the index of its first line among
    diffQuotes(unified) (hunk headers count as a line each), matching signs and text; among several
    matches, the one whose line number is nearest. -1: the diff no longer has those lines. */
export function findDiffLines(unified: string, quoted: readonly DiffQuote[]): number {
  if (quoted.length === 0) return -1;
  const lines = diffQuotes(unified);
  let best = -1;
  let bestGap = Infinity;
  for (let i = 0; i + quoted.length <= lines.length; i++) {
    if (!quoted.every((q, n) => { const l = lines[i + n]; return !!l && l.sign === q.sign && l.text === q.text; })) continue;
    const gap = Math.abs((lines[i]!.no ?? 0) - (quoted[0]!.no ?? 0));
    if (gap < bestGap) { best = i; bestGap = gap; }
  }
  return best;
}

/** "line 12" or "lines 12–14", by the numbers the diff shows. */
export function lineRange(lines: readonly DiffQuote[]): string {
  const nos = lines.map((l) => l.no).filter((n): n is number => n !== null);
  if (nos.length === 0) return 'the selected lines';
  const first = nos[0]!;
  const last = nos[nos.length - 1]!;
  return first === last ? `line ${first}` : `lines ${first}–${last}`;
}

/** What an anchor points at, in a few words (a thread's heading, a queued message's line). */
export function anchorLabel(a: CommentAnchor): string {
  if (a.kind === 'text') return a.where === 'plan' ? 'Plan' : 'Walkthrough';
  if (a.kind === 'diff') return `${a.file.slice(a.file.lastIndexOf('/') + 1)} · ${lineRange(a.lines)}`;
  return `${a.name}${a.region ? ' · region' : ''}${a.time !== undefined ? ` · ${clock(a.time)}` : ''}`;
}

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// ── The message a comment becomes ───────────────────────────────────────────────────────────

const quoteBlock = (text: string): string => text.split('\n').map((l) => `> ${l}`).join('\n');

/** The steering message for a comment: what it is about, quoted, then the owner's words. The id
    lets the session's answer be linked back to the thread. `media`: what main knows of a commented
    file (its path on disk, its size, whether the marked region goes along as an image). */
export function steeringMessage(
  thread: { id: string; anchor: CommentAnchor }, text: string,
  opts: { followUp?: boolean; media?: { path: string | null; size?: { width: number; height: number } | null; cropped?: boolean } } = {},
): string {
  const a = thread.anchor;
  const said = text.trim();
  const tail = `(Comment ${thread.id}. Mention ${thread.id} when you answer it, so the reply shows under the comment.)`;
  if (opts.followUp) return `Following up on comment ${thread.id} (${anchorLabel(a)}):\n\n${said}\n\n${tail}`;
  if (a.kind === 'text') {
    const where = a.where === 'plan' ? 'your plan' : 'your walkthrough';
    return `Comment on ${where}, on this part:\n\n${quoteBlock(a.quote)}\n\n${said}\n\n${tail}`;
  }
  if (a.kind === 'diff') {
    const body = a.lines.map((l) => `${l.sign}${l.text}`).join('\n');
    return `Comment on your change to ${a.file}, ${lineRange(a.lines)}:\n\n\`\`\`diff\n${body}\n\`\`\`\n\n${said}\n\n${tail}`;
  }
  const what = /\.(mp4|m4v|webm|mov|ogv)$/i.test(a.name) ? 'recording' : 'screenshot';
  const at = a.time !== undefined ? ` at ${clock(a.time)}` : '';
  const file = opts.media?.path ? ` (${opts.media.path})` : '';
  const where = a.region
    ? `, on the region ${describeRegion(a.region, opts.media?.size)}${opts.media?.cropped ? '; that region is attached as an image' : ''}`
    : '';
  return `Comment on the ${what} ${a.name}${file}${at}${where}:\n\n${said}\n\n${tail}`;
}

/** The comment ids a text names. */
export function commentIdsIn(text: string): string[] {
  return [...new Set(text.match(COMMENT_ID) ?? [])];
}
