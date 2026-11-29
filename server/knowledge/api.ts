// Settings → Knowledge's one IPC method (`knowledge(request)`): checks what the page sent and runs
// it on the store. The page names a project by folder, and only a folder the app knows as a
// project (projects()) is accepted, so the page can never have a file written anywhere else.
import path from 'node:path';
import { z } from 'zod';
import { MAX_BODY, MAX_TAG, MAX_TAGS, MAX_TITLE, type KnowledgeReply, type KnowledgeRequest } from '../../shared/knowledge.ts';
import { ID } from './entry.ts';
import { KnowledgeRefused, type KnowledgeStore } from './store.ts';

export interface KnowledgeApiDeps {
  store: KnowledgeStore;
  /** The folders the app knows as projects (orchestrators, folder zones, app-data stores). */
  projects(): Promise<string[]>;
  /** Asks where to save an export and writes it; the file, or null when cancelled. */
  saveExport(name: string, json: string): Promise<string | null>;
  /** Asks for an export file and reads it; null when cancelled. */
  openImport(): Promise<string | null>;
  changed?(): void;
}

const folder = z.string().min(1).max(4096).refine((f) => path.isAbsolute(f), 'an absolute path');
const id = z.string().max(80).regex(ID);
const draft = z.object({
  title: z.string().max(MAX_TITLE * 2),
  tags: z.array(z.string().max(MAX_TAG * 2)).max(MAX_TAGS * 2),
  body: z.string().max(MAX_BODY * 2),
  pinned: z.boolean().optional(),
}).strict();
const REQUEST = z.discriminatedUnion('op', [
  z.object({ op: z.literal('projects') }).strict(),
  z.object({ op: z.literal('list'), folder }).strict(),
  z.object({ op: z.literal('save'), folder, id: id.nullable(), draft }).strict(),
  z.object({ op: z.literal('pin'), folder, id, pinned: z.boolean() }).strict(),
  z.object({ op: z.literal('delete'), folder, id }).strict(),
  z.object({ op: z.literal('seen'), folder, id }).strict(),
  z.object({ op: z.literal('preview'), folder, task: z.string().max(20_000) }).strict(),
  z.object({ op: z.literal('export'), folder }).strict(),
  z.object({ op: z.literal('import'), folder }).strict(),
]);

export function parseKnowledgeRequest(value: unknown): KnowledgeRequest {
  const r = REQUEST.safeParse(value);
  if (!r.success) throw new TypeError(`Not a knowledge request: ${r.error.issues[0]?.message ?? 'bad shape'}`);
  return r.data as KnowledgeRequest;
}

export async function handleKnowledge(value: unknown, deps: KnowledgeApiDeps): Promise<KnowledgeReply> {
  const req = parseKnowledgeRequest(value);
  const { store } = deps;
  if (req.op === 'projects') {
    const seen = new Set<string>();
    const out: Extract<KnowledgeReply, { op: 'projects' }>['projects'] = [];
    for (const f of await deps.projects()) {
      const view = await store.view(f).catch(() => null);
      if (view === null || seen.has(view.folder)) continue;
      seen.add(view.folder);
      out.push({ folder: view.folder, name: path.basename(view.folder) || view.folder, entries: view.entries.length, unseen: view.entries.filter((e) => e.unseen).length });
    }
    // Projects with entries first, then by name.
    out.sort((a, b) => Number(b.entries > 0) - Number(a.entries > 0) || a.name.localeCompare(b.name));
    return { op: 'projects', projects: out };
  }
  // Only a known project: resolved to its root, as the store keeps it.
  const known = new Set<string>();
  for (const f of await deps.projects()) known.add((await store.info(f).catch(() => null))?.folder ?? '');
  const root = (await store.info(req.folder)).folder;
  if (!known.has(root)) throw new Error('That folder is not a project on the canvas.');
  try {
    switch (req.op) {
      case 'list': return { op: 'list', project: await store.view(root) };
      case 'save': {
        const e = await store.save(root, req.id, { ...req.draft, author: 'owner', ...(req.id === null ? { source: null } : {}) });
        deps.changed?.();
        return { op: 'saved', id: e.id, project: await store.view(root) };
      }
      case 'pin': await store.pin(root, req.id, req.pinned); return { op: 'list', project: await store.view(root) };
      case 'delete': await store.remove(root, req.id); deps.changed?.(); return { op: 'list', project: await store.view(root) };
      case 'seen': await store.seen(root, req.id); deps.changed?.(); return { op: 'list', project: await store.view(root) };
      case 'preview': {
        const { picks, block } = await store.preview(root, req.task);
        return { op: 'preview', block, entries: picks.map((p) => ({ id: p.entry.id, title: p.entry.title, pinned: p.pinned, author: p.entry.author, score: Math.round(p.score * 100) / 100 })) };
      }
      case 'export': {
        const bundle = await store.exportBundle(root);
        const file = await deps.saveExport(`${path.basename(root) || 'project'}-knowledge.json`, `${JSON.stringify(bundle, null, 2)}\n`);
        return { op: 'exported', file, count: bundle.entries.length };
      }
      case 'import': {
        const text = await deps.openImport();
        if (text === null) return { op: 'imported', added: 0, refused: [], project: await store.view(root) };
        let parsed: unknown;
        try { parsed = JSON.parse(text); } catch { throw new KnowledgeRefused('This file is not an Agent canvas knowledge export.'); }
        const result = await store.importBundle(root, parsed);
        deps.changed?.();
        return { op: 'imported', ...result, project: await store.view(root) };
      }
    }
  } catch (err) {
    // A refusal reaches the page as its own words.
    if (err instanceof KnowledgeRefused) throw new Error(err.message);
    throw err;
  }
}
