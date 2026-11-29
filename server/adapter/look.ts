// What a finished turn made for the owner to look at, from what happened rather than from what its
// answer says. A file counts only when it exists and was written while the turn ran: an image or
// video a tool read, wrote or named in a command, or one in a folder or at a path the answer points
// to. A screenshot a tool returned inline counts as it is. A local preview address counts when the
// answer gives it as running now. Plans ("I'll save the screenshots to /tmp/after"), the word
// "screenshots" and paths to older files are not something to look at. Read by shared/attention.ts.
import { hash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mediaKind } from '../../shared/chatMedia.ts';
import type { LookItem } from '../../shared/types.ts';

/** What the reader saw of a turn that bears on it. Times are epoch ms. */
export interface LookClues {
  /** When the turn began (its prompt) and its last record. */
  start: number;
  end: number;
  /** Image and video paths the turn's tools read, wrote or named in a command. */
  files: string[];
  /** Images tool results returned with no file behind them (a screenshot tool's). */
  inline: number;
  /** The turn's final answer. */
  answer: string;
}

/** At most this many things are listed. */
const MAX_ITEMS = 12;
/** A file's time may sit a little either side of the turn's records. */
const SLACK_BEFORE = 2_000;
const SLACK_AFTER = 5_000;
/** The owner's own attachments are what they showed the session, not what it made. */
const ATTACHMENTS = `${path.sep}.agent-canvas${path.sep}attachments${path.sep}`;

/** A sentence about what will happen, not what did: its paths and addresses are plans. */
const LATER = /\b(?:i'll|i will|i'm going to|we'll|will be|going to|after (?:the )?(?:relaunch|restart|reopen|install|update)|once (?:the|it|that)|when (?:the|it) (?:relaunch|restart|reopen)|next,? i\b|then i\b)/i;
/** A preview named as no longer running. */
const STOPPED = /\b(?:stopped|no longer|not running|isn't running|shut down|killed)\b/i;

const PATH = /(?:^|[\s`'"(<[])((?:~|\/)[^\s`'"()<>[\]]+)/g;
const PREVIEW = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:\/[^\s`'"()<>[\]]*)?/gi;

const expand = (p: string, home: string): string => (p === '~' || p.startsWith('~/') ? path.join(home, p.slice(1)) : p);
const tidy = (p: string): string => p.replace(/[.,;:!?]+$/, '');

/** The sentences of an answer that say what is, not what will be. */
function present(answer: string): string[] {
  return answer.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim() !== '' && !LATER.test(s));
}

/** Paths and preview addresses an answer gives as there now. */
export function answerClues(answer: string): { paths: string[]; previews: string[] } {
  const paths: string[] = [];
  const previews: string[] = [];
  for (const sentence of present(answer)) {
    for (const m of sentence.matchAll(PATH)) paths.push(tidy(m[1]!));
    if (!STOPPED.test(sentence)) for (const m of sentence.matchAll(PREVIEW)) previews.push(tidy(m[0]));
  }
  return { paths, previews };
}

/** Image and video paths in a shell command (where a screenshot or recording was written). */
export function commandFiles(command: string): string[] {
  return [...command.matchAll(PATH)].map((m) => tidy(m[1]!)).filter((p) => mediaKind(p) !== null);
}

type Stat = (file: string) => Promise<{ isFile(): boolean; isDirectory(): boolean; mtimeMs: number } | null>;
type List = (dir: string) => Promise<string[]>;
const realStat: Stat = (file) => fs.stat(file).catch(() => null);
const realList: List = (dir) => fs.readdir(dir).catch(() => []);

/** Recent answers: a turn's clues give the same things while its files stay as they are. */
const cache = new Map<string, { at: number; items: LookItem[] }>();
const CACHE_MS = 30_000;

export async function findLook(clues: LookClues, opts: { home?: string; stat?: Stat; list?: List; now?: number } = {}): Promise<LookItem[]> {
  // Retain a digest per turn. The answer in these clues can be hundreds of KB.
  const key = opts.stat || opts.list || opts.home !== undefined ? null : hash('sha256', JSON.stringify(clues), 'base64');
  const now = opts.now ?? Date.now();
  const hit = key === null ? undefined : cache.get(key);
  if (hit && now - hit.at < CACHE_MS) return hit.items;
  const matches = await look(clues, opts.home ?? os.homedir(), opts.stat ?? realStat, opts.list ?? realList);
  // Regex matches and normalized paths can be V8 slices of the entire answer.
  const items = matches.length ? structuredClone(matches) : matches;
  if (key !== null) {
    cache.set(key, { at: now, items });
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
  }
  return items;
}

async function look(clues: LookClues, home: string, stat: Stat, list: List): Promise<LookItem[]> {
  const from = clues.start - SLACK_BEFORE;
  const to = clues.end + SLACK_AFTER;
  const made = (mtime: number) => mtime >= from && mtime <= to;
  const items: LookItem[] = [];
  const seen = new Set<string>();
  const add = async (file: string): Promise<void> => {
    const kind = mediaKind(file);
    if (kind === null || seen.has(file) || file.includes(ATTACHMENTS) || items.length >= MAX_ITEMS) return;
    seen.add(file);
    const s = await stat(file);
    if (s?.isFile() && made(s.mtimeMs)) items.push({ kind, path: file });
  };

  const { paths, previews } = answerClues(clues.answer);
  for (const raw of paths) {
    const p = path.normalize(expand(raw, home));
    if (!path.isAbsolute(p) || p.includes(ATTACHMENTS)) continue;
    if (mediaKind(p) !== null) { await add(p); continue; }
    // A folder the answer points to: the images and videos written into it during the turn.
    if (seen.has(p) || /\.[a-z0-9]{1,5}$/i.test(p)) continue;
    seen.add(p);
    if (!(await stat(p))?.isDirectory()) continue;
    for (const name of (await list(p)).sort()) await add(path.join(p, name));
  }
  for (const raw of clues.files) {
    const p = path.normalize(expand(raw, home));
    if (path.isAbsolute(p)) await add(p);
  }
  for (let i = 0; i < clues.inline && items.length < MAX_ITEMS; i++) items.push({ kind: 'image' });
  const preview = previews[0];
  if (preview && items.length < MAX_ITEMS) items.push({ kind: 'preview', url: preview });
  return items;
}
