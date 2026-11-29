// The knowledge base in the app (docs/knowledge.md): the store over each project's folder, the hook
// the briefs and the agents' tools use, and Settings → Knowledge's IPC method with its export and
// import dialogs. The demo keeps a throwaway store in its profile, seeded with this project's
// lessons, an agent's write-back and one brief, so Settings has something real to show.
import { app, dialog, type BrowserWindow } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { KnowledgeReply } from '../shared/knowledge.ts';
import { handleKnowledge } from '../server/knowledge/api.ts';
import type { KnowledgeHook } from '../server/knowledge/hook.ts';
import { SEEDS } from '../server/knowledge/seeds.ts';
import { KnowledgeStore } from '../server/knowledge/store.ts';
import { ownerWords, projectOf } from '../server/knowledge/where.ts';

/** The demo project whose knowledge Settings shows first. */
export const DEMO_KNOWLEDGE_FOLDER = '/Users/demo/Documents/garden-sim';
const MAX_IMPORT = 5 * 1024 * 1024;

export interface KnowledgeMain {
  hook: KnowledgeHook;
  handle(value: unknown): Promise<KnowledgeReply>;
}

export function createKnowledgeMain(opts: {
  demo: boolean;
  /** `<data>/knowledge`, or the demo profile's. */
  dataDir: string;
  /** Folders the canvas knows as projects: orchestrators' and folder zones'. */
  folders(): string[];
  window(): BrowserWindow | null;
}): KnowledgeMain {
  const personal: string[] = [];
  if (!opts.demo) void ownerWords().then((w) => personal.push(...w), () => {});
  const roots = new Map<string, Promise<{ root: string; repo: boolean }>>();
  const store = new KnowledgeStore({
    dataDir: opts.dataDir,
    // The demo's folders are invented: each keeps its entries in app data.
    project: opts.demo ? async (f) => ({ root: path.resolve(f), repo: false }) : (f) => {
      // Cached a minute: a folder does not often become a repository.
      let p = roots.get(f);
      if (!p) { p = projectOf(f); roots.set(f, p); setTimeout(() => roots.delete(f), 60_000).unref(); }
      return p;
    },
    personal: () => personal,
    now: Date.now,
  });
  const hook: KnowledgeHook = { store };
  const ready = opts.demo ? seedDemo(store) : Promise.resolve();
  const projects = async (): Promise<string[]> => {
    await ready;
    const out = new Set(opts.folders().filter((f) => path.isAbsolute(f)));
    for (const f of await store.appProjects()) out.add(f);
    if (opts.demo) out.add(DEMO_KNOWLEDGE_FOLDER);
    return [...out];
  };
  return {
    hook,
    handle: (value) => handleKnowledge(value, {
      store, projects,
      saveExport: async (name, json) => {
        const w = opts.window();
        const options = { title: 'Export knowledge', defaultPath: path.join(app.getPath('downloads'), name), filters: [{ name: 'Knowledge export', extensions: ['json'] }] };
        const r = w ? await dialog.showSaveDialog(w, options) : await dialog.showSaveDialog(options);
        if (r.canceled || !r.filePath) return null;
        await fs.writeFile(r.filePath, json);
        return r.filePath;
      },
      openImport: async () => {
        const w = opts.window();
        const options = { title: 'Import knowledge', properties: ['openFile' as const], filters: [{ name: 'Knowledge export', extensions: ['json'] }] };
        const r = w ? await dialog.showOpenDialog(w, options) : await dialog.showOpenDialog(options);
        const file = r.filePaths[0];
        if (r.canceled || !file) return null;
        if ((await fs.stat(file)).size > MAX_IMPORT) throw new Error('That file is too big to be a knowledge export.');
        return fs.readFile(file, 'utf8');
      },
    }),
  };
}

async function seedDemo(store: KnowledgeStore): Promise<void> {
  const folder = DEMO_KNOWLEDGE_FOLDER;
  if ((await store.load(folder)).entries.length > 0) return;
  for (const s of SEEDS) await store.save(folder, null, { title: s.title, tags: s.tags, body: s.body, pinned: s.pinned, author: 'owner', source: 'seed' });
  // A worker's write-back, from the brief it was given: new to the owner.
  const { record } = await store.brief(folder, 'Fix the reconnection dialog so it does not stack on a flaky network', 'worker');
  await store.attach(record.id, 'demo-reconnect');
  await store.save(folder, null, {
    title: 'The reconnection dialog must not stack',
    tags: ['network', 'dialog'],
    body: 'A dropped socket fires `close` once per retry. Debounce the dialog on the connection id, or a flaky network opens one dialog per retry.',
    author: 'agent', source: `brief:${record.id}`,
  });
}
