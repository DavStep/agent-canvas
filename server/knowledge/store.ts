// A project's knowledge base on disk (docs/knowledge.md). A project that is a git repository keeps
// its entries in the repository, at `.agent-canvas/knowledge/<id>.md`, so lessons travel with the
// project and are reviewed in git like code. Any other folder keeps them in the app's data folder
// (`<data>/knowledge/projects/<hash>/`). What is machine-local (which agent-written entries the
// owner has looked at, and which briefs had which entries) stays in `<data>/knowledge/state.json`.
//
// Every write is scanned first (scan.ts) and refused with the reason. Files the store did not
// write (an agent's file, an edit in git) are scanned as they are read: one that fails is never
// injected, and Settings shows it with the reason.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_BODY, MAX_TITLE, type KnowledgeAuthor, type KnowledgeBriefRecord, type KnowledgeEntry, type KnowledgeEntryView,
  type KnowledgeProjectView, type KnowledgeRefusal, type KnowledgeStoreInfo,
} from '../../shared/knowledge.ts';
import { cleanTags, day, EntryError, formatEntry, ID, parseEntry, slug } from './entry.ts';
import { refusal, scanText } from './scan.ts';
import { choose, MAX_PINNED } from './retrieve.ts';
import { renderBlock, type BriefRole } from './brief.ts';

export const REPO_DIR = path.join('.agent-canvas', 'knowledge');
/** Briefs remembered for Settings and for resolving a worker's `source: brief:<id>`. */
const MAX_BRIEFS = 300;
/** A store is read on demand (a brief, Settings), never on a timer, and never more than this:
    the files read, and one file's size (an entry's body is at most 4000 characters). */
export const MAX_FILES = 400;
export const MAX_FILE_BYTES = 32 * 1024;

export class KnowledgeRefused extends Error {}

export interface KnowledgeDeps {
  /** `<data>/knowledge`: the app-data stores and the machine-local state. */
  dataDir: string;
  /** The project a folder belongs to (a checkout's main worktree) and whether it is in a git
      repository. */
  project(folder: string): Promise<{ root: string; repo: boolean }>;
  /** Words that identify the owner (email, account name, home folder), never stored. */
  personal(): string[];
  now(): number;
}

/** What a session or the owner gives to save. */
export interface EntryInput {
  title: string; tags?: string[]; body: string; pinned?: boolean;
  author: KnowledgeAuthor;
  /** `session:<card id>`, `brief:<id>`, `seed`, or null. */
  source?: string | null;
}

interface State {
  /** folder → entry id → the content hash the owner last saw. */
  seen: Record<string, Record<string, string>>;
  briefs: (KnowledgeBriefRecord & { folder: string })[];
}

const hash = (e: KnowledgeEntry): string => createHash('sha1').update(`${e.title}\n${e.tags.join(',')}\n${e.body}`).digest('hex').slice(0, 16);
const firstLine = (text: string): string => (text.split('\n').find((l) => l.trim() !== '') ?? '').trim().slice(0, 140);

export interface Loaded { info: KnowledgeStoreInfo; entries: KnowledgeEntry[]; refused: KnowledgeRefusal[] }

export class KnowledgeStore {
  private state: State | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly deps: KnowledgeDeps) {}

  /** Where `folder`'s project keeps its entries. */
  async info(folder: string): Promise<KnowledgeStoreInfo> {
    const { root, repo } = await this.deps.project(folder);
    if (repo) return { folder: root, kind: 'repo', dir: path.join(root, REPO_DIR) };
    const key = createHash('sha1').update(root).digest('hex').slice(0, 16);
    return { folder: root, kind: 'app', dir: path.join(this.deps.dataDir, 'projects', key) };
  }

  /** The project folders that have an app-data store. */
  async appProjects(): Promise<string[]> {
    const dir = path.join(this.deps.dataDir, 'projects');
    const names = await fs.readdir(dir).catch(() => [] as string[]);
    const out: string[] = [];
    for (const n of names) {
      const folder = await fs.readFile(path.join(dir, n, 'folder.txt'), 'utf8').catch(() => null);
      if (folder !== null && folder.trim() !== '') out.push(folder.trim());
    }
    return out;
  }

  /** Every entry that reads and passes the scan, and the files that do not. */
  async load(folder: string): Promise<Loaded> {
    const info = await this.info(folder);
    const names = (await fs.readdir(info.dir).catch(() => [] as string[])).filter((n) => n.endsWith('.md') && !/^readme\.md$/i.test(n)).sort();
    const entries: KnowledgeEntry[] = [];
    const refused: KnowledgeRefusal[] = [];
    const ctx = { inRepo: info.kind === 'repo', personal: this.deps.personal() };
    for (const name of names.slice(0, MAX_FILES)) {
      const file = path.join(info.dir, name);
      const id = name.slice(0, -3);
      let text: string; let at = this.deps.now();
      try {
        const st = await fs.stat(file);
        at = st.mtimeMs;
        if (!st.isFile()) continue;
        if (st.size > MAX_FILE_BYTES) { refused.push({ file: name, reason: `Not read: it is larger than ${MAX_FILE_BYTES / 1024} KB; keep one short lesson per entry.`, at }); continue; }
        text = await fs.readFile(file, 'utf8');
      } catch { continue; }
      if (!ID.test(id)) { refused.push({ file: name, reason: 'Not read: an entry\'s file name is lowercase words joined by hyphens.', at }); continue; }
      const finding = scanText(text, ctx);
      if (finding) { refused.push({ file: name, reason: refusal(finding), at }); continue; }
      try {
        entries.push(parseEntry(id, text));
      } catch (err) {
        refused.push({ file: name, reason: `Not read: ${err instanceof EntryError ? err.message : String(err)}.`, at });
      }
    }
    if (names.length > MAX_FILES) refused.push({ file: `${names.length - MAX_FILES} more files`, reason: `Not read: a store keeps at most ${MAX_FILES} entries. Delete or merge old ones.`, at: this.deps.now() });
    return { info, entries, refused };
  }

  /** Scans and writes an entry: a new one when `id` is null. Throws KnowledgeRefused with the reason. */
  async save(folder: string, id: string | null, input: EntryInput): Promise<KnowledgeEntry> {
    const title = input.title.replace(/\s+/g, ' ').trim();
    const body = input.body.replace(/\r\n/g, '\n').trim();
    if (title === '') throw new KnowledgeRefused('Refused: an entry needs a title.');
    if (title.length > MAX_TITLE) throw new KnowledgeRefused(`Refused: the title is longer than ${MAX_TITLE} characters; keep it to one line.`);
    if (body === '') throw new KnowledgeRefused('Refused: an entry needs a body saying what to do and why.');
    if (body.length > MAX_BODY) throw new KnowledgeRefused(`Refused: the body is longer than ${MAX_BODY} characters; keep one lesson per entry.`);
    const tags = cleanTags(input.tags ?? []);
    const { info, entries } = await this.load(folder);
    const ctx = { inRepo: info.kind === 'repo', personal: this.deps.personal() };
    for (const [part, text] of [['the title', title], ['the tags', tags.join(' ')], [null, body]] as const) {
      const finding = scanText(text, ctx);
      if (finding) throw new KnowledgeRefused(refusal(finding, part ?? undefined));
    }
    const before = id === null ? undefined : entries.find((e) => e.id === id);
    if (id !== null && !before) throw new KnowledgeRefused(`No entry has the id ${id}.`);
    const pinned = input.pinned ?? before?.pinned ?? false;
    if (pinned && !before?.pinned && entries.filter((e) => e.pinned).length >= MAX_PINNED) {
      throw new KnowledgeRefused(`Refused: ${MAX_PINNED} entries are pinned already, the most a brief takes. Unpin one first.`);
    }
    const today = day(this.deps.now());
    const taken = new Set(entries.map((e) => e.id));
    const names = await fs.readdir(info.dir).catch(() => [] as string[]);
    for (const n of names) taken.add(n.replace(/\.md$/, ''));
    let newId = before?.id ?? slug(title);
    if (!before) for (let i = 2; taken.has(newId); i++) newId = `${slug(title).slice(0, 56)}-${i}`;
    const entry: KnowledgeEntry = {
      id: newId, title, tags, body, pinned,
      author: input.author,
      source: input.source !== undefined ? input.source : before?.source ?? null,
      created: before?.created ?? today, updated: today,
    };
    await this.writeFile(info, entry);
    // The owner wrote or rewrote it: there is nothing new in it for them to look at.
    if (input.author === 'owner') await this.markSeen(info.folder, entry);
    return entry;
  }

  async pin(folder: string, id: string, pinned: boolean): Promise<KnowledgeEntry> {
    const { info, entries } = await this.load(folder);
    const e = entries.find((x) => x.id === id);
    if (!e) throw new KnowledgeRefused(`No entry has the id ${id}.`);
    if (e.pinned === pinned) return e;
    if (pinned && entries.filter((x) => x.pinned).length >= MAX_PINNED) {
      throw new KnowledgeRefused(`${MAX_PINNED} entries are pinned already, the most a brief takes. Unpin one first.`);
    }
    const next = { ...e, pinned };
    await this.writeFile(info, next);
    return next;
  }

  /** Removes an entry's file (also one the scan refused, so a secret can be taken out). */
  async remove(folder: string, id: string): Promise<void> {
    if (!ID.test(id)) throw new KnowledgeRefused(`No entry has the id ${id}.`);
    const info = await this.info(folder);
    try { await fs.unlink(path.join(info.dir, `${id}.md`)); } catch { throw new KnowledgeRefused(`No entry has the id ${id}.`); }
    await this.update((s) => { delete s.seen[info.folder]?.[id]; });
  }

  /** The owner opened it: an agent's entry is no longer new to them. */
  async seen(folder: string, id: string): Promise<void> {
    const { info, entries } = await this.load(folder);
    const e = entries.find((x) => x.id === id);
    if (!e) return;
    const ids = new Set(entries.map((x) => x.id));
    // Entries deleted outside the app (in git) leave the seen list here too, so it stays small.
    await this.update((s) => {
      const mine = (s.seen[info.folder] ??= {});
      for (const k of Object.keys(mine)) if (!ids.has(k)) delete mine[k];
      mine[e.id] = hash(e);
    });
  }

  /** Settings → Knowledge's view of a project. */
  async view(folder: string): Promise<KnowledgeProjectView> {
    const { info, entries, refused } = await this.load(folder);
    const state = await this.readState();
    const briefs = state.briefs.filter((b) => b.folder === info.folder);
    const seen = state.seen[info.folder] ?? {};
    const sessionOf = (source: string | null): string | null => {
      if (source?.startsWith('session:')) return source.slice(8) || null;
      if (source?.startsWith('brief:')) return briefs.find((b) => b.id === source.slice(6))?.session ?? null;
      return null;
    };
    const views: KnowledgeEntryView[] = entries.map((e) => {
      const uses = briefs.filter((b) => b.entries.some((x) => x.id === e.id));
      return {
        ...e,
        unseen: e.author === 'agent' && seen[e.id] !== hash(e),
        session: sessionOf(e.source),
        used: uses.length,
        lastUsed: uses.reduce<number | null>((m, b) => (m === null || b.at > m ? b.at : m), null),
      };
    });
    // Pinned first, then the newest; within a day by title.
    views.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated.localeCompare(a.updated) || a.title.localeCompare(b.title));
    return { ...info, entries: views, refused, briefs: briefs.slice(-30).reverse().map(({ folder: _f, ...b }) => b) };
  }

  /**
   * The knowledge block for a brief about `task`, and the record of what went in. The record is
   * kept, so Settings shows which entries each brief had and a worker's `source: brief:<id>`
   * finds its chat; `attach` adds the chat's id once it exists.
   */
  async brief(folder: string, task: string, role: BriefRole): Promise<{ block: string; record: KnowledgeBriefRecord; store: KnowledgeStoreInfo }> {
    const { info, entries } = await this.load(folder);
    const state = await this.readState();
    const seen = state.seen[info.folder] ?? {};
    const id = `k${randomBytes(4).toString('hex')}`;
    const { text, used } = renderBlock({
      picks: choose(entries, task), store: info, role, briefId: id,
      reviewed: (eid) => { const e = entries.find((x) => x.id === eid); return e !== undefined && seen[eid] === hash(e); },
    });
    const record: KnowledgeBriefRecord = {
      id, at: this.deps.now(), role, session: null, task: firstLine(task),
      entries: used.map((p) => ({ id: p.entry.id, title: p.entry.title, pinned: p.pinned, author: p.entry.author })),
    };
    await this.update((s) => { s.briefs = [...s.briefs, { ...record, folder: info.folder }].slice(-MAX_BRIEFS); });
    return { block: text, record, store: info };
  }

  /** The chat a brief went to, once it is known. */
  async attach(briefId: string, session: string): Promise<void> {
    await this.update((s) => { const b = s.briefs.find((x) => x.id === briefId); if (b) b.session = session; });
  }

  /** What would go into a brief about `task`, without recording one (Settings' preview). */
  async preview(folder: string, task: string): Promise<{ picks: ReturnType<typeof choose>; block: string }> {
    const { info, entries } = await this.load(folder);
    const picks = choose(entries, task);
    const { text, used } = renderBlock({ picks, store: info, role: 'worker', briefId: 'preview', reviewed: () => false });
    return { picks: used, block: text };
  }

  /** Every entry of a project, for a file the owner keeps or carries to another Mac. */
  async exportBundle(folder: string): Promise<{ format: 'agent-canvas-knowledge'; version: 1; exported: string; entries: KnowledgeEntry[] }> {
    const { entries } = await this.load(folder);
    return { format: 'agent-canvas-knowledge', version: 1, exported: day(this.deps.now()), entries };
  }

  /** Adds a bundle's entries, each scanned for this store; a clash of ids gets a new id. */
  async importBundle(folder: string, bundle: unknown): Promise<{ added: number; refused: { title: string; reason: string }[] }> {
    const b = bundle as { format?: unknown; entries?: unknown } | null;
    if (b === null || typeof b !== 'object' || b.format !== 'agent-canvas-knowledge' || !Array.isArray(b.entries)) {
      throw new KnowledgeRefused('This file is not an Agent canvas knowledge export.');
    }
    let added = 0;
    const refused: { title: string; reason: string }[] = [];
    for (const raw of b.entries.slice(0, 500) as Record<string, unknown>[]) {
      const title = typeof raw?.title === 'string' ? raw.title : '';
      try {
        const pinned = raw.pinned === true;
        const input: EntryInput = {
          title, body: typeof raw.body === 'string' ? raw.body : '',
          tags: Array.isArray(raw.tags) ? raw.tags.filter((t): t is string => typeof t === 'string') : [],
          author: raw.author === 'owner' ? 'owner' : 'agent',
          source: typeof raw.source === 'string' && /^(?:seed|session:[\w:.-]+|brief:\w+)$/.test(raw.source) ? raw.source : null,
        };
        // A pin that no longer fits comes in unpinned rather than not at all.
        try { await this.save(folder, null, { ...input, pinned }); } catch (err) {
          if (pinned && err instanceof KnowledgeRefused && /pinned already/.test(err.message)) await this.save(folder, null, input);
          else throw err;
        }
        added++;
      } catch (err) {
        refused.push({ title: title || '(untitled)', reason: err instanceof Error ? err.message : String(err) });
      }
    }
    return { added, refused };
  }

  private async writeFile(info: KnowledgeStoreInfo, entry: KnowledgeEntry): Promise<void> {
    await fs.mkdir(info.dir, { recursive: true });
    if (info.kind === 'app') await fs.writeFile(path.join(info.dir, 'folder.txt'), `${info.folder}\n`);
    const file = path.join(info.dir, `${entry.id}.md`);
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, formatEntry(entry));
    await fs.rename(tmp, file);
  }

  private async markSeen(folder: string, e: KnowledgeEntry): Promise<void> {
    await this.update((s) => { (s.seen[folder] ??= {})[e.id] = hash(e); });
  }

  private async readState(): Promise<State> {
    if (this.state) return this.state;
    try {
      const parsed = JSON.parse(await fs.readFile(path.join(this.deps.dataDir, 'state.json'), 'utf8')) as Partial<State>;
      this.state = { seen: parsed.seen && typeof parsed.seen === 'object' ? parsed.seen : {}, briefs: Array.isArray(parsed.briefs) ? parsed.briefs : [] };
    } catch {
      this.state = { seen: {}, briefs: [] };
    }
    return this.state;
  }

  /** Changes the state and saves it, one change at a time. */
  private update(change: (s: State) => void): Promise<void> {
    const next = this.writing.then(async () => {
      const s = await this.readState();
      change(s);
      await fs.mkdir(this.deps.dataDir, { recursive: true });
      const file = path.join(this.deps.dataDir, 'state.json');
      await fs.writeFile(`${file}.tmp`, JSON.stringify(s));
      await fs.rename(`${file}.tmp`, file);
    });
    this.writing = next.catch(() => {});
    return next;
  }
}
