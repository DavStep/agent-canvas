// Claude's most recently used sessions, from the transcripts in <CLAUDE_HOME>/projects/<folder>/.
// Only each transcript's first and last 32 KB are read (they can be over 100 MB): the head gives
// the folder and the first prompt, head and tail the title records, the tail the branch and model.
import fs from 'node:fs/promises';
import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { promptLine, splitFiles } from '../../shared/attachments.ts';
import type { SessionInterruption } from '../../shared/types.ts';
import { ClaudeTurnTracker } from '../interruptions.ts';
import { openQuestion, turnOutcome, type Outcome } from '../../shared/outcome.ts';
import { turnStep } from '../adapter/transcript.ts';
import { readBrief } from '../../shared/brief.ts';

export interface RecentSession {
  promptId?: string;
  lastPromptAt?: number;
  completedAt?: number;
  id: string;
  cwd: string;
  name: string;
  /** The first record's time, else lastActive. */
  startedAt: number;
  /** When the transcript was last written (epoch ms). */
  lastActive: number;
  branch: string | null;
  model: string | null;
  /** How its last turn was cut off (a limit, an error, or no process left mid-turn), else absent. */
  interruption?: SessionInterruption;
  /** What its last finished turn amounts to (shared/outcome.ts). */
  outcome?: Outcome;
  /** The question its last answer puts to the owner as its own block, not answered yet. */
  openQuestion?: string;
}

const HEAD_BYTES = 32 * 1024;
const TAIL_BYTES = 32 * 1024;
const MAX_NAME = 60;

interface Candidate { id: string; file: string; mtimeMs: number; size: number }
interface Parsed { mtimeMs: number; size: number; session: RecentSession | null }


type Rec = {
  uuid?: unknown;
  subtype?: unknown; isApiErrorMessage?: unknown; error?: unknown; apiErrorStatus?: unknown; quotaLimits?: unknown; apiErrorParams?: unknown;
  isCompactSummary?: unknown; isVisibleInTranscriptOnly?: unknown;
  type?: unknown; isSidechain?: unknown; isMeta?: unknown; cwd?: unknown; timestamp?: unknown; gitBranch?: unknown;
  customTitle?: unknown; aiTitle?: unknown; summary?: unknown; message?: { model?: unknown; content?: unknown; stop_reason?: unknown };
};

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** Cut at MAX_NAME characters on a word, the cut marked with an ellipsis. */
export function shortName(text: string): string {
  // A prompt's attached files block is not its name: its words are, or the files' names.
  const flat = promptLine(text).replace(/\s+/g, ' ').trim();
  if (flat.length <= MAX_NAME) return flat;
  const cut = flat.slice(0, MAX_NAME - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** A prompt the owner typed: plain text, not a slash-command echo or other injected markup. */
function promptText(r: Rec): string | null {
  if (r.type !== 'user' || r.isMeta === true) return null;
  const content = r.message?.content;
  const text = typeof content === 'string' ? content
    : Array.isArray(content) ? content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text as string).join('\n') : '';
  const t = text.trim();
  return t === '' || t.startsWith('<') ? null : t;
}

function records(text: string): Rec[] {
  const out: Rec[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as unknown;
      if (typeof r === 'object' && r !== null) out.push(r as Rec);
    } catch {
      // a line cut by the window edge, or one being written
    }
  }
  return out;
}

/** The head and tail windows (or the whole file when it is small), cut at line ends. */
async function readEnds(file: string, size: number): Promise<{ head: string; tail: string }> {
  const handle = await fs.open(file, 'r');
  try {
    if (size <= HEAD_BYTES + TAIL_BYTES) {
      const buf = Buffer.alloc(size);
      const { bytesRead } = await handle.read(buf, 0, size, 0);
      return { head: buf.subarray(0, bytesRead).toString('utf8'), tail: '' };
    }
    const head = Buffer.alloc(HEAD_BYTES);
    const tail = Buffer.alloc(TAIL_BYTES);
    const h = await handle.read(head, 0, HEAD_BYTES, 0);
    const t = await handle.read(tail, 0, TAIL_BYTES, size - TAIL_BYTES);
    const headText = head.subarray(0, h.bytesRead).toString('utf8');
    const tailText = tail.subarray(0, t.bytesRead).toString('utf8');
    const nl = tailText.indexOf('\n');
    return { head: headText.slice(0, Math.max(0, headText.lastIndexOf('\n'))), tail: nl === -1 ? '' : tailText.slice(nl + 1) };
  } finally {
    await handle.close();
  }
}

/** The last turn in a tail window, read as a live session's is (transcript.ts): its final answer's
    outcome and open question. Nothing when the window holds no prompt and answer after it, or
    the turn did not finish (its last record is no answer). */
function lastTurn(end: Rec[]): { outcome?: Outcome; openQuestion?: string } {
  const main = end.filter((r) => r.isSidechain !== true);
  const from = main.findLastIndex((r) => promptText(r) !== null || isBrief(r));
  if (from < 0) return {};
  const turn = main.slice(from + 1);
  const blocks = (r: Rec): { type?: unknown; text?: unknown; name?: unknown; id?: unknown; input?: unknown; tool_use_id?: unknown; is_error?: unknown }[] =>
    (Array.isArray(r.message?.content) ? r.message.content : []) as never;
  const lastAssistant = turn.findLast((r) => r.type === 'assistant');
  if (!lastAssistant || lastAssistant.message?.stop_reason === 'tool_use' || !blocks(lastAssistant).some((b) => b.type === 'text')) return {};
  const id = (lastAssistant.message as { id?: unknown } | undefined)?.id;
  const answer = turn.filter((r) => r.type === 'assistant' && (r.message as { id?: unknown } | undefined)?.id === id)
    .flatMap((r) => blocks(r).filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text as string)).join('\n\n');
  const results = new Map<string, boolean>();
  for (const r of turn) for (const b of blocks(r)) if (b.type === 'tool_result' && typeof b.tool_use_id === 'string') results.set(b.tool_use_id, b.is_error === true);
  const steps = turn.filter((r) => r.type === 'assistant').flatMap((r) => blocks(r).filter((b) => b.type === 'tool_use')
    .map((b) => turnStep(b as never, typeof b.id === 'string' && results.has(b.id) ? { failed: results.get(b.id)! } : undefined)));
  const outcome = turnOutcome(answer, steps);
  const asked = openQuestion(answer);
  return { ...(outcome ? { outcome } : {}), ...(asked ? { openQuestion: asked } : {}) };
}

/** A brief another agent sent (shared/brief.ts): a prompt too, though it opens with markup. */
const isBrief = (r: Rec): boolean => {
  if (r.type !== 'user' || r.isMeta === true) return false;
  const c = r.message?.content;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b?.type === 'text').map((b) => String(b.text ?? '')).join('\n') : '';
  return readBrief(splitFiles(text).text.trimStart()).mark !== null;
};

async function parse(c: Candidate): Promise<RecentSession | null> {
  const { head, tail } = await readEnds(c.file, c.size);
  const first = records(head);
  const tailRecords = records(tail);
  const all = [...first, ...tailRecords];
  // On a truncated file, the first prompt cannot establish when the owner last spoke.
  const lastPrompt = (c.size <= HEAD_BYTES + TAIL_BYTES ? first : tailRecords).findLast(r => !r.isSidechain && promptText(r) !== null);
  const lastPromptAt = Date.parse(str(lastPrompt?.timestamp) ?? '');
  // A transcript that is all sidechain is a subagent's.
  if (first.length > 0 && first.every((r) => r.isSidechain === true)) return null;
  const main = all.filter((r) => r.isSidechain !== true);
  const title = main.findLast((r) => r.type === 'custom-title' && str(r.customTitle))?.customTitle as string | undefined;
  const aiTitle = main.findLast((r) => r.type === 'ai-title' && str(r.aiTitle))?.aiTitle as string | undefined;
  const summary = main.findLast((r) => r.type === 'summary' && str(r.summary))?.summary as string | undefined;
  let prompt: string | null = null;
  for (const r of main) if ((prompt = promptText(r)) !== null) break;
  const cwd = main.map((r) => str(r.cwd)).find((v) => v !== null) ?? '';
  const started = main.map((r) => (typeof r.timestamp === 'string' ? Date.parse(r.timestamp) : NaN)).find((t) => Number.isFinite(t));
  const branch = main.map((r) => str(r.gitBranch)).findLast((v) => v !== null) ?? null;
  const model = main.map((r) => (r.type === 'assistant' ? str(r.message?.model) : null)).findLast((m) => m !== null && m !== '<synthetic>') ?? null;
  // How the last turn ended, from the end of the file: no process runs it now. A tail window with
  // no whole record (one huge line) says nothing.
  const end = tail === '' ? first : tailRecords;
  const turn = new ClaudeTurnTracker();
  for (const record of end) turn.add(record);
  const interruption = turn.result(false);
  const last = lastTurn(end);
  return {
    ...(interruption ? { interruption } : {}),
    ...(last.outcome ? { outcome: last.outcome } : {}),
    ...(last.openQuestion ? { openQuestion: last.openQuestion } : {}),
    ...(typeof lastPrompt?.uuid === 'string' ? { promptId: lastPrompt.uuid } : {}),
    ...(Number.isFinite(lastPromptAt) ? { lastPromptAt } : {}),
    ...(turn.completedAt !== undefined ? { completedAt: turn.completedAt } : {}),
    id: c.id, cwd, name: shortName(title ?? aiTitle ?? summary ?? prompt ?? ''), startedAt: started ?? c.mtimeMs, lastActive: c.mtimeMs,
    branch: branch === 'HEAD' ? null : branch, model,
  };
}

function transcriptName(name: string): boolean {
  return name.endsWith('.jsonl') && !name.startsWith('agent-');
}

async function candidate(file: string): Promise<Candidate | null> {
  try {
    const st = await fs.stat(file);
    if (st.isFile()) return { id: path.basename(file, '.jsonl'), file, mtimeMs: st.mtimeMs, size: st.size };
  } catch { /* removed while scanning */ }
  return null;
}

async function candidates(projectsDir: string): Promise<Map<string, Candidate>> {
  const out = new Map<string, Candidate>();
  const folders = await fs.readdir(projectsDir).catch(() => []);
  for (const folder of folders) {
    const dir = path.join(projectsDir, folder);
    const names = await fs.readdir(dir).catch(() => []);
    for (const name of names.filter(transcriptName)) {
      const c = await candidate(path.join(dir, name));
      if (c) out.set(c.file, c);
    }
  }
  return out;
}

/** Maintain the recent list from macOS file events. Reconcile periodically for lost
    events and on platforms where recursive watching is unavailable. Reads are serialized by Store. */
export class RecentClaudeIndex {
  private watcher: FSWatcher | null = null;
  private scannedAt = -Infinity;
  private changed = new Set<string>();
  private files = new Map<string, Candidate>();
  private parsed = new Map<string, Parsed>();
  private sessions: RecentSession[] = [];

  constructor(private readonly dir: string, private readonly limit: number) {}

  private ensureWatch(): void {
    if (this.watcher) return;
    try {
      this.watcher = watch(this.dir, { recursive: true, persistent: false }, (event, name) => {
        const parts = name?.split(path.sep);
        if (!parts || (parts.length === 1 && event === 'rename')) this.scannedAt = -Infinity;
        else if (parts.length === 2 && transcriptName(parts[1]!)) this.changed.add(path.join(this.dir, name!));
      });
      this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null; this.scannedAt = -Infinity; });
      this.scannedAt = -Infinity;
    } catch { /* a missing directory may appear on a later poll */ }
  }

  async read(watching: boolean): Promise<RecentSession[]> {
    if (this.limit <= 0) return [];
    if (watching) this.ensureWatch();
    const full = !watching || performance.now() - this.scannedAt >= (this.watcher ? 60_000 : 5_000);
    if (!full && !this.changed.size) return this.sessions;
    const changed = this.changed;
    this.changed = new Set(); // events during I/O belong to the next poll
    if (full) {
      this.scannedAt = performance.now();
      this.files = await candidates(this.dir);
    } else {
      for (const file of changed) {
        const c = await candidate(file);
        if (c) this.files.set(file, c);
        else this.files.delete(file);
      }
    }
    const sorted = [...this.files.values()].sort((a, b) => b.mtimeMs - a.mtimeMs || a.id.localeCompare(b.id));
    this.sessions = await mostRecent(sorted, this.limit, this.parsed);
    return this.sessions;
  }

  close(): void {
    this.watcher?.close();
    this.watcher = null;
    this.scannedAt = -Infinity;
    this.files.clear();
    this.changed.clear();
    this.parsed.clear();
    this.sessions = [];
  }
}

export function recentClaude(projectsDir: string, limit = 40): Promise<RecentSession[]> {
  return new RecentClaudeIndex(projectsDir, limit).read(false);
}

async function mostRecent(all: Candidate[], limit: number, cache: Map<string, Parsed>): Promise<RecentSession[]> {
  const out: RecentSession[] = [];
  const kept = new Set<string>();
  for (const c of all) {
    if (out.length >= limit) break;
    kept.add(c.file);
    let parsed = cache.get(c.file);
    if (parsed?.mtimeMs !== c.mtimeMs || parsed.size !== c.size) {
      let session: RecentSession | null = null;
      try {
        session = await parse(c);
      } catch {
        session = null; // unreadable now; tried again when it changes
      }
      parsed = { mtimeMs: c.mtimeMs, size: c.size, session };
      cache.set(c.file, parsed);
    }
    if (parsed.session) out.push(parsed.session);
  }
  for (const file of cache.keys()) if (!kept.has(file)) cache.delete(file);
  return out;
}
