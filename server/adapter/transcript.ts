// Finds a session's transcript and reads facts from its tail only.
// Transcripts can be over 100 MB, so nothing here reads a whole file.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RunStep } from '../../shared/types.ts';
import { promptLine } from '../../shared/attachments.ts';
import type { SessionInterruption } from '../../shared/types.ts';
import { ClaudeTurnTracker, type ClaudeRecord } from '../interruptions.ts';
import { RecentCache } from '../../shared/recentCache.ts';
import { commandFiles, findLook } from './look.ts';
import { handoffsOf, handoffTarget, isHandoffTool, type Handoff } from '../../shared/delegation.ts';
import { mediaKind } from '../../shared/chatMedia.ts';
import type { LookItem } from '../../shared/types.ts';
import { answerBody, openQuestion, turnOutcome, type Outcome, type TurnStep } from '../../shared/outcome.ts';

export interface PendingTool { name: string; input: Record<string, unknown> }
export interface TranscriptTail {
  completedAt?: number;
  /** The session's title: one the owner gave (custom-title), else the app's own (ai-title). */
  title?: string;
  lastPromptAt?: number;
  lastPrompt: string | null;
  lastAnswer: string | null;
  /** The last words of an answer longer than lastAnswer keeps. */
  answerEnd?: string;
  /** What the last turn made for the owner to look at (look.ts). */
  look?: LookItem[];
  /** The sessions the last turn handed work to (shared/delegation.ts). */
  handoffs?: Handoff[];
  /** What the last turn amounts to, when its answer came after its prompt (shared/outcome.ts). */
  outcome?: Outcome;
  /** The question the last answer puts to the owner as its own block, not answered yet. */
  openQuestion?: string;
  branch: string | null;
  model: string | null;
  pendingTool: PendingTool | null;
  recentSteps?: RunStep[];
  lastBlock: 'text' | 'thinking' | 'tool_use' | null;
  /** The usage limit or API error the last turn ended on (the process is alive, so an open turn is no cut-off). */
  interruption?: SessionInterruption | null;
}

const MAX_STRING = 2000;
/** How much of a long answer's end is kept, for a closing question. */
const ANSWER_END = 400;
const DEFAULT_MAX_BYTES = 400_000;

/** The last title read from each transcript: a long turn can push the title records out of the window. */
const titles = new RecentCache<string, string>(512);

/** Hits only: a session whose transcript is not written yet is looked up again next time. */
const found = new RecentCache<string, string>(512);

async function transcriptStat(file: string): Promise<{ file: string; mtimeMs: number } | null> {
  try {
    const stat = await fs.stat(file, { throwIfNoEntry: false });
    return stat?.isFile() ? { file, mtimeMs: stat.mtimeMs } : null;
  } catch {
    return null;
  }
}

export async function findTranscript(projectsDir: string, sessionId: string): Promise<string | null> {
  return (await findTranscriptStat(projectsDir, sessionId))?.file ?? null;
}

/** Session files can arrive before their transcripts. Share just the lazy directory
    listing across one poll's misses. Never cache a miss across polls. */
export function transcriptLookup(projectsDir: string) {
  let listing: Promise<string[]> | undefined;
  const folders = () => listing ??= fs.readdir(projectsDir).then(names => names.sort());
  return (sessionId: string) => findTranscriptStat(projectsDir, sessionId, folders);
}

/** Looking up a path already checks its file metadata. The poller uses that same mtime. */
export async function findTranscriptStat(projectsDir: string, sessionId: string, list?: () => Promise<string[]>) {
  const key = `${projectsDir}\0${sessionId}`;
  const cached = found.get(key);
  if (cached) {
    const hit = await transcriptStat(cached);
    if (hit) return hit;
    found.delete(key); // moved or removed: look it up again
  }
  let folders: string[];
  try {
    folders = list ? await list() : (await fs.readdir(projectsDir)).sort();
  } catch {
    return null;
  }
  for (const folder of folders) {
    const candidate = path.join(projectsDir, folder, `${sessionId}.jsonl`);
    const hit = await transcriptStat(candidate);
    if (hit) {
      found.set(key, candidate);
      return hit;
    }
  }
  return null;
}

const cut = (s: string): string => (s.length > MAX_STRING ? structuredClone(s.slice(0, MAX_STRING)) : s);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function cutInput(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return {};
  return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === 'string' ? cut(v) : v]));
}

export async function readWindow(file: string, maxBytes: number = DEFAULT_MAX_BYTES): Promise<string> {
  const handle = await fs.open(file, 'r');
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - maxBytes);
    const buf = Buffer.alloc(size - start);
    const { bytesRead } = await handle.read(buf, 0, buf.length, start);
    const text = buf.subarray(0, bytesRead).toString('utf8');
    if (start === 0) return text;
    const nl = text.indexOf('\n');
    return nl === -1 ? '' : text.slice(nl + 1);
  } finally {
    await handle.close();
  }
}

type Block = { type?: unknown; text?: unknown; id?: unknown; name?: unknown; input?: unknown; tool_use_id?: unknown; is_error?: unknown; content?: unknown };
type Rec = { timestamp?: unknown; type?: unknown; isSidechain?: unknown; isMeta?: unknown; gitBranch?: unknown; lastPrompt?: unknown; customTitle?: unknown; aiTitle?: unknown; message?: { id?: unknown; model?: unknown; content?: unknown } };

const blocksOf = (r: Rec): Block[] =>
  Array.isArray(r.message?.content) ? (r.message.content as unknown[]).filter((b): b is Block => typeof b === 'object' && b !== null) : [];

/** A user record the owner typed: plain text, or blocks that are not all tool results. The app's
    own notes in the owner's voice (an image's size after a Read, say) are not prompts. */
function isPrompt(r: Rec): boolean {
  if (r.isMeta === true) return false;
  const content = r.message?.content;
  if (typeof content === 'string') return true;
  return Array.isArray(content) && blocksOf(r).some((b) => b.type !== 'tool_result');
}

/** A tool call as shared/outcome.ts reads it: an edit, a shell command's text, or a tool's name. */
export function turnStep(block: Block, result: { failed: boolean } | undefined): TurnStep {
  const name = str(block.name) ?? 'Tool';
  const ok = result === undefined ? null : !result.failed;
  if (name === 'Edit' || name === 'Write' || name === 'MultiEdit' || name === 'NotebookEdit') {
    const input = cutInput(block.input);
    return { kind: 'edit', text: str(input.file_path) ?? str(input.notebook_path) ?? name, ok };
  }
  if (name === 'Bash') return { kind: 'command', text: (str(cutInput(block.input).command) ?? '').slice(0, 2000), ok };
  return { kind: 'tool', text: name, ok };
}

function finishedStep(block: Block, failed: boolean, durationMs: number): RunStep {
  const input = cutInput(block.input);
  const editPath = str(input.file_path) ?? str(input.notebook_path);
  const file = path.basename(editPath ?? '');
  const name = str(block.name) ?? 'Tool';
  let kind: RunStep['kind'] = 'tool';
  let target = '';
  switch (name) {
    case 'Read': kind = 'read'; target = file; break;
    case 'Edit': case 'Write': case 'MultiEdit': case 'NotebookEdit': kind = 'edit'; target = file; break;
    case 'Glob': case 'Grep': case 'WebSearch': kind = 'search'; target = str(input.pattern) ?? str(input.query) ?? ''; break;
    case 'Bash': kind = 'command'; target = str(input.command) ?? ''; break;
  }
  return {
    kind, label: (target ? `${name} ${target}` : name).replace(/\s+/g, ' ').slice(0, 160),
    status: failed ? 'failed' : 'done',
    ...(kind === 'edit' && editPath ? { path: editPath } : {}),
    ...(Number.isFinite(durationMs) && durationMs >= 0 ? { durationMs } : {}),
  };
}

/** A tool result's words: its text, or its text blocks joined. */
const resultText = (content: unknown): string => (typeof content === 'string' ? content
  : Array.isArray(content) ? content.filter((c): c is Block => typeof c === 'object' && c !== null && c.type === 'text' && typeof c.text === 'string').map((c) => c.text as string).join('\n') : '');

type Answer = { messageId: string | null; texts: string[]; at: number };
/** An answer's whole text: every record of its message. */
const answerText = (answers: Answer[], answer: Answer): string =>
  (answer.messageId === null ? answer.texts : answers.filter((a) => a.messageId === answer.messageId).flatMap((a) => a.texts)).join('\n\n');

export async function readTail(file: string, maxBytes: number = DEFAULT_MAX_BYTES, previousTitle?: string): Promise<TranscriptTail> {
  const tail: TranscriptTail = { lastPrompt: null, lastAnswer: null, branch: null, model: null, pendingTool: null, lastBlock: null };
  let text: string;
  try {
    text = await readWindow(file, maxBytes);
  } catch {
    return tail;
  }

  // The app streams one assistant message as several records, one content block each,
  // sharing message.id; parallel tool calls land in separate records.
  let finalAssistant: Rec | null = null;
  const answers: Answer[] = [];
  const toolUses: { block: Block; at: number; time: number }[] = [];
  const lastResultAt = new Map<string, { at: number; time: number; failed: boolean }>();
  // Tool results that carried images, by the call they answer (a screenshot tool's, a Read's).
  const imageResults: { id: string; at: number }[] = [];
  // The results of calls that hand work to other sessions: which session, and whether it went.
  const handoffResults = new Map<string, string>();
  const handoffIds = new Set<string>();
  let lastPromptAt = 0;
  let promptTime = NaN;
  let firstTime = NaN;
  let lastTime = NaN;
  let customTitle: string | null = null;
  let aiTitle: string | null = null;
  let at = 0;
  const turn = new ClaudeTurnTracker();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let r: Rec;
    try {
      r = JSON.parse(line) as Rec;
    } catch {
      continue;
    }
    if (typeof r !== 'object' || r === null || r.isSidechain === true) continue;
    at++;
    turn.add(r as ClaudeRecord);
    const time = Date.parse(str(r.timestamp) ?? '');
    if (Number.isFinite(time)) {
      if (!Number.isFinite(firstTime)) firstTime = time;
      lastTime = time;
    }

    const branch = str(r.gitBranch);
    if (branch !== null) tail.branch = cut(branch);

    if (r.type === 'custom-title') {
      customTitle = str(r.customTitle)?.trim() || customTitle;
    } else if (r.type === 'ai-title') {
      aiTitle = str(r.aiTitle)?.trim() || aiTitle;
    } else if (r.type === 'last-prompt') {
      const p = str(r.lastPrompt);
      if (p !== null) tail.lastPrompt = cut(promptLine(p));
    } else if (r.type === 'assistant') {
      finalAssistant = r;
      const model = str(r.message?.model);
      if (model !== null) tail.model = cut(model);
      const blocks = blocksOf(r);
      const texts = blocks.filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text as string);
      answers.push({ messageId: str(r.message?.id), texts, at });
      for (const b of blocks) {
        if (b.type !== 'tool_use' || typeof b.name !== 'string') continue;
        toolUses.push({ block: b, at, time });
        if (typeof b.id === 'string' && isHandoffTool(b.name)) handoffIds.add(b.id);
      }
    } else if (r.type === 'user') {
      if (isPrompt(r)) { lastPromptAt = at; promptTime = time; }
      for (const b of blocksOf(r)) {
        if (b.type !== 'tool_result' || typeof b.tool_use_id !== 'string') continue;
        lastResultAt.set(b.tool_use_id, { at, time, failed: b.is_error === true });
        if (handoffIds.has(b.tool_use_id)) handoffResults.set(b.tool_use_id, resultText(b.content));
        if (Array.isArray(b.content) && (b.content as Block[]).some((c) => c?.type === 'image')) imageResults.push({ id: b.tool_use_id, at });
      }
    }
  }

  if (turn.completedAt !== undefined) tail.completedAt = turn.completedAt;
  const title = customTitle ?? aiTitle;
  const known = title !== null ? cut(title) : previousTitle ?? titles.get(file);
  if (known !== undefined) {
    tail.title = known;
    titles.set(file, known);
  }

  const answer = answers.findLast((a) => a.texts.length > 0);
  const whole = answer ? answerText(answers, answer) : '';
  if (answer) {
    // Without its Outcome line: the outcome travels on its own (below), the words as words.
    tail.lastAnswer = cut(answerBody(whole));
    if (whole.length > MAX_STRING) tail.answerEnd = structuredClone(whole.slice(-ANSWER_END));
  }
  // What the turn made to look at: files its tools read, wrote or named that were written during
  // it, screenshots tools returned inline, and what its answer points to (look.ts).
  const files: string[] = [];
  const turnUses = new Map<string, Block>();
  for (const { block, at: usedAt } of toolUses) {
    if (usedAt < lastPromptAt) continue;
    if (typeof block.id === 'string') turnUses.set(block.id, block);
    const input = cutInput(block.input);
    const file = str(input.file_path);
    if (block.name === 'Bash') files.push(...commandFiles(str(input.command) ?? ''));
    else if (file !== null && mediaKind(file) !== null) files.push(file);
  }
  // A Read's image is its file, checked above; any other tool's is a screenshot with no file.
  const inline = imageResults.filter((r) => r.at > lastPromptAt && turnUses.get(r.id)?.name !== 'Read').length;
  if (Number.isFinite(promptTime)) tail.lastPromptAt = promptTime;
  const start = Number.isFinite(promptTime) ? promptTime : firstTime;
  // With no times known no file can be placed in the turn: only inline screenshots and a preview count.
  const look = await findLook({ start, end: lastTime, files, inline, answer: answer && answer.at > lastPromptAt ? whole : '' });
  if (look.length) tail.look = look;

  // Where the turn handed its work: calls to other sessions that went through.
  const handoffs = handoffsOf(toolUses.filter(({ block, at: usedAt }) => usedAt > lastPromptAt && typeof block.id === 'string' && handoffResults.has(block.id))
    .map(({ block }) => ({ name: block.name as string, target: handoffTarget(block.input), output: handoffResults.get(block.id as string) ?? null,
      failed: lastResultAt.get(block.id as string)?.failed ?? true })));
  if (handoffs.length) tail.handoffs = handoffs;

  // What the turn amounts to: its answer's Outcome line, held to what its tools did.
  if (answer && answer.at > lastPromptAt) {
    const steps = toolUses.filter(({ at: usedAt }) => usedAt > lastPromptAt).map(({ block }) => turnStep(block, typeof block.id === 'string' ? lastResultAt.get(block.id) : undefined));
    const outcome = turnOutcome(whole, steps);
    if (outcome) tail.outcome = outcome;
    const asked = openQuestion(whole);
    if (asked) tail.openQuestion = asked;
  }

  // A call from an earlier turn that never got a result (interrupted, say) is not pending now.
  const pending = toolUses.findLast(({ block, at: usedAt }) => {
    if (usedAt < lastPromptAt) return false;
    const resultAt = typeof block.id === 'string' ? lastResultAt.get(block.id)?.at : undefined;
    return resultAt === undefined || resultAt < usedAt;
  });
  if (pending) tail.pendingTool = { name: cut(pending.block.name as string), input: cutInput(pending.block.input) };

  const recent: RunStep[] = [];
  for (let i = toolUses.length - 1; i >= 0 && recent.length < 2; i--) {
    const use = toolUses[i]!;
    if (use.at < lastPromptAt) break;
    const result = typeof use.block.id === 'string' ? lastResultAt.get(use.block.id) : undefined;
    if (result && result.at > use.at) recent.unshift(finishedStep(use.block, result.failed, result.time - use.time));
  }
  if (recent.length) tail.recentSteps = recent;

  if (finalAssistant) {
    const last = blocksOf(finalAssistant).at(-1)?.type;
    tail.lastBlock = last === 'text' || last === 'thinking' || last === 'tool_use' ? last : null;
  }
  const interruption = turn.result(true);
  if (interruption) tail.interruption = interruption;
  return tail;
}
