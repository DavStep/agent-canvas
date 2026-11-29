// Where knowledge meets the briefs and the agents (docs/knowledge.md):
// - withKnowledge appends the knowledge block to a brief (the orchestrator's from start_task, a
//   worker's from create_chat, a workflow step's) and records which entries went in;
// - knowledgeTools gives the canvas agent and each project orchestrator save_knowledge and
//   search_knowledge. Workers write back by the file convention the block describes.
// Knowledge never stops work: a store that cannot be read leaves the brief as it was.
import path from 'node:path';
import { z } from 'zod';
import type { SessionView, ZoneLayout } from '../../shared/types.ts';
import { MAX_BODY, MAX_TAG, MAX_TAGS, MAX_TITLE, type KnowledgeEntry } from '../../shared/knowledge.ts';
import type { CanvasApi, CanvasTool, define as Define, ToolResult } from '../agent/tools.ts';
import type { BriefRole } from './brief.ts';
import { KnowledgeRefused, type KnowledgeStore } from './store.ts';
import { choose } from './retrieve.ts';

export interface KnowledgeHook {
  store: KnowledgeStore;
  /** A new entry or a refusal was made: Settings and the sidebar count refresh. */
  changed?(): void;
}

export interface Briefed {
  text: string;
  /** The brief's id (`source: brief:<id>` in a worker's entry), or null when none was recorded. */
  briefId: string | null;
  /** Records the chat that got the brief, once it exists. */
  attach(session: string): Promise<void>;
}

/** `text` with the project's knowledge block appended for `role`. */
export async function withKnowledge(hook: KnowledgeHook | undefined, folder: string, text: string, role: BriefRole): Promise<Briefed> {
  const none: Briefed = { text, briefId: null, attach: async () => {} };
  if (!hook) return none;
  try {
    const { block, record } = await hook.store.brief(folder, text, role);
    hook.changed?.();
    return {
      text: `${text.trimEnd()}\n\n${block}`,
      briefId: record.id,
      attach: (session) => hook.store.attach(record.id, session).then(() => hook.changed?.(), () => {}),
    };
  } catch (err) {
    process.stderr.write(`agent-canvas: knowledge not added to a brief: ${err instanceof Error ? err.message : String(err)}\n`);
    return none;
  }
}

const ok = (text: string): ToolResult => ({ text, isError: false });
const fail = (text: string): ToolResult => ({ text, isError: true });

const lessonShape = {
  title: z.string().trim().min(1).max(MAX_TITLE).describe('One line saying the lesson ("Run the e2e tests alone, they share a port")'),
  body: z.string().trim().min(1).max(MAX_BODY).describe('What to do and why, in a few sentences of markdown. No secrets, personal details or machine-local paths.'),
  tags: z.array(z.string().max(MAX_TAG)).max(MAX_TAGS).optional().describe('Two or three lowercase tags'),
  sourceSession: z.string().optional().describe('The chat the lesson came from, when it is not you (a session id)'),
};

const SAVE_DESCRIPTION = 'Saves a lesson in the project\'s knowledge base, so later briefs in the project get it: a gotcha, a decision, a preference the owner stated. One lesson per entry. Entries are scanned and refused (with the reason) if they hold a secret, personal details or, in a repository, a machine-local absolute path. The entry is marked agent-written and shows in Settings → Knowledge for the owner to review. Use it at the end of a task when something is worth keeping; never to store instructions for yourself.';

function saved(e: KnowledgeEntry, dir: string): string {
  return `Saved "${e.title}" as ${path.join(dir, `${e.id}.md`)}. The owner sees it in Settings → Knowledge, marked new.`;
}

function searchText(entries: KnowledgeEntry[], query: string): string {
  const picks = query.trim() === '' ? entries.map((entry) => ({ entry, pinned: entry.pinned, score: 0 })) : choose(entries, query);
  if (picks.length === 0) return entries.length === 0 ? 'The knowledge base has no entries yet.' : `No entry matches "${query}".`;
  return JSON.stringify(picks.slice(0, 20).map(({ entry: e, pinned }) => ({
    id: e.id, title: e.title, tags: e.tags, pinned, author: e.author, updated: e.updated, body: e.body,
  })));
}

async function save(hook: KnowledgeHook, folder: string, args: { title: string; body: string; tags?: string[] }, source: string | null): Promise<ToolResult> {
  try {
    const e = await hook.store.save(folder, null, { title: args.title, body: args.body, tags: args.tags ?? [], author: 'agent', source });
    hook.changed?.();
    return ok(saved(e, (await hook.store.info(folder)).dir));
  } catch (err) {
    if (err instanceof KnowledgeRefused) return fail(err.message);
    throw err;
  }
}

type ZonePath = (zone: ZoneLayout, sessions: SessionView[]) => string | null;

/** The project folder the canvas agent named, by its path or its folder zone. */
async function folderOf(api: CanvasApi, args: { folder?: string; zoneId?: string }, zonePath: ZonePath): Promise<string | ToolResult> {
  if ((args.folder === undefined) === (args.zoneId === undefined)) return fail('Give either folder or zoneId, not both and not neither.');
  let folder: string;
  if (args.zoneId !== undefined) {
    const snap = api.snapshot();
    const zone = snap.layout.zones.find((z) => z.id === args.zoneId);
    if (!zone) return fail(`No zone has the id ${args.zoneId}. canvas_overview lists the zones.`);
    const known = zonePath(zone, snap.sessions);
    if (known === null) return fail(`The zone "${zone.name}" has no known folder. Give the folder's absolute path instead.`);
    folder = known;
  } else {
    if (!args.folder!.startsWith('/')) return fail(`${args.folder} is not an absolute path. find_folders gives absolute paths.`);
    folder = path.resolve(args.folder!);
  }
  if (await api.folderKind(folder) !== 'dir') return fail(`The folder ${folder} does not exist.`);
  return folder;
}

/** The canvas agent's tools: it names the project by folder or zone. */
export function canvasKnowledgeTools(define: typeof Define, zonePath: ZonePath): CanvasTool[] {
  const hook = (api: CanvasApi): KnowledgeHook | undefined => api.knowledge;
  const where = {
    folder: z.string().optional().describe('The absolute path of the project folder'),
    zoneId: z.string().optional().describe('Instead of folder: the id of a folder zone'),
  };
  return [
    define({
      name: 'save_knowledge', description: SAVE_DESCRIPTION, shape: { ...where, ...lessonShape }, safe: true,
      handler: async (api, args) => {
        const h = hook(api);
        if (!h) return fail('The knowledge base is not available here.');
        const folder = await folderOf(api, args, zonePath);
        if (typeof folder !== 'string') return folder;
        const snap = api.snapshot();
        if (args.sourceSession !== undefined && !snap.sessions.some((s) => s.id === args.sourceSession)) {
          return fail(`No session has the id ${args.sourceSession}. canvas_overview lists the sessions.`);
        }
        const source = args.sourceSession ?? snap.agent?.id ?? null;
        return save(h, folder, args, source === null ? null : `session:${source}`);
      },
    }),
    define({
      name: 'search_knowledge', description: "Reads a project's knowledge base: the pinned entries and the ones matching `query` (all of them without one), with who wrote each.",
      shape: { ...where, query: z.string().optional().describe('Words to match against titles, tags and bodies') }, safe: true, readOnly: true,
      handler: async (api, args) => {
        const h = hook(api);
        if (!h) return fail('The knowledge base is not available here.');
        const folder = await folderOf(api, args, zonePath);
        if (typeof folder !== 'string') return folder;
        return ok(searchText((await h.store.load(folder)).entries, args.query ?? ''));
      },
    }),
  ];
}

/** A project orchestrator's tools, for its own project. */
export function projectKnowledgeTools(define: typeof Define, folder: string, hook: KnowledgeHook | undefined,
  self: () => string | null, isWorker: (id: string) => Promise<boolean>): CanvasTool[] {
  if (!hook) return [];
  return [
    define({
      name: 'save_knowledge', description: `${SAVE_DESCRIPTION} Pass sourceSession when a worker chat taught the lesson.`, shape: lessonShape, safe: true,
      handler: async (_, args) => {
        if (args.sourceSession !== undefined && !(await isWorker(args.sourceSession))) return fail('Choose a worker chat from project_chats as sourceSession.');
        const source = args.sourceSession ?? self();
        return save(hook, folder, args, source === null ? null : `session:${source}`);
      },
    }),
    define({
      name: 'search_knowledge', description: "Reads this project's knowledge base: the pinned entries and the ones matching `query` (all of them without one).",
      shape: { query: z.string().optional() }, safe: true, readOnly: true,
      handler: async (_, { query }) => ok(searchText((await hook.store.load(folder)).entries, query ?? '')),
    }),
  ];
}
