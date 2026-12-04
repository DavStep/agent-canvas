import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mediaTypes } from '../shared/chatMedia.ts';
import { relativeSteps } from '../shared/files.ts';
import { assetId, boardId, boardSchema, edgeKey, patchSchema, type MediaSource, type MindBoard, type MindBoardsApi, type MindNode, type MindPatch } from '../shared/mindBoards.ts';
import { RecentCache } from '../shared/recentCache.ts';
import { projectFolders } from '../server/agent/projectFolders.ts';
import { saveJsonAtomic } from '../server/persist.ts';
import { sniffImage } from './boardImages.ts';
import { confine, projectRoot, type ProjectFilesOptions } from './files.ts';

interface Options extends ProjectFilesOptions {
  dataDir: string;
  artifact(root: string, session: string, media: string): Promise<string | null>;
  attachment(root: string, file: string): Promise<string | null>;
  pick(): Promise<string[]>;
  fetchFile(url: string, init: RequestInit): Promise<Response>;
}
const missing = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';
const maxBytes = 512 * 1024 * 1024;
const dataFile = (dir: string, id: string) => path.join(dir, id + '.json');

async function readBoard(dir: string, id: string) {
  return boardSchema.parse(JSON.parse(await fs.readFile(dataFile(dir, id), 'utf8')));
}

/** The private copy is made first. Its bytes determine its type and its repeat-safe name. */
async function keep(file: string, dir: string): Promise<string> {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const temp = path.join(dir, randomUUID() + '.part');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > maxBytes) throw new Error('Choose a media file of at most 512 MB.');
    const head = Buffer.alloc(64);
    await handle.read(head, 0, head.length, 0);
    const image = sniffImage(head);
    let ext = image?.ext;
    if (!ext && head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) ext = 'webm';
    if (!ext && head.toString('ascii', 4, 8) === 'ftyp') ext = head.toString('ascii', 8, 12) === 'qt  ' ? 'mov' : 'mp4';
    if (!ext && head.toString('ascii', 0, 4) === 'OggS') ext = 'ogv';
    if (!ext || !Object.hasOwn(mediaTypes, ext)) throw new Error('Choose a supported local image or video.');
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const out = await fs.open(temp, 'wx', 0o600);
    const digest = createHash('sha256');
    try {
      for await (const chunk of handle.createReadStream({ start: 0, end: stat.size - 1, autoClose: false })) {
        digest.update(chunk);
        await out.writeFile(chunk);
      }
    } finally { await out.close(); }
    const asset = digest.digest('hex') + '.' + ext;
    await fs.rename(temp, path.join(dir, asset));
    return asset;
  } finally {
    await handle.close();
    await fs.rm(temp, { force: true });
  }
}

export function createMindBoards(opts: Options): MindBoardsApi & {
  remove(root: string, id: string): Promise<void>;
  pick(root: string, id: string): Promise<MindBoard>;
  serve(request: Request): Promise<Response>;
} {
  const homes = new RecentCache<string, Promise<string>>(64);
  function folder(root: string) {
    const cached = homes.get(root);
    if (cached) return cached;
    const dir = projectFolders(root).then(roots => path.join(opts.dataDir, createHash('sha256').update(roots[0] ?? root).digest('hex')));
    homes.set(root, dir);
    void dir.catch(() => homes.delete(root));
    return dir;
  }
  const pending = new Map<string, Promise<unknown>>();
  async function serialize<T>(key: string, run: () => Promise<T>): Promise<T> {
    const next = Promise.resolve(pending.get(key)).catch(() => {}).then(run);
    pending.set(key, next);
    try { return await next; } finally { if (pending.get(key) === next) pending.delete(key); }
  }
  async function edit(root: string, patch: MindPatch, picked = new Map<string, string>()) {
    const dir = await folder(root);
    const assets = path.join(dir, patch.id);
    let before: MindBoard;
    try { before = await readBoard(dir, patch.id); } catch (err) {
      if (!missing(err)) throw err;
      if (!patch.name) throw new Error('Give the new board a name.');
      before = { version: 1, id: patch.id, name: patch.name, nodes: [], connections: [] };
    }
    async function resolveSource(src: MediaSource) {
      if ('asset' in src) {
        if (!before.nodes.some(n => n.asset === src.asset)) throw new Error('Choose an asset already on this board.');
        return src.asset;
      }
      let file: string | null;
      if ('projectFile' in src) file = await confine(root, relativeSteps(src.projectFile));
      else if ('attachment' in src) file = await opts.attachment(root, src.attachment);
      else file = await opts.artifact(root, src.session, src.media);
      if (!file) throw new Error('That media is unavailable in this project.');
      return keep(file, assets);
    }
    const nodes = new Map(before.nodes.map(n => [n.id, n]));
    const edges = new Map(before.connections.map(e => [edgeKey(e), e]));
    const newAssets = new Set<string>();
    let committed = before;
    try {
      for (const id of patch.removeNodes ?? []) {
        nodes.delete(id);
        for (const [key, e] of edges) if (e.from === id || e.to === id) edges.delete(key);
      }
      for (const p of patch.nodes ?? []) {
        const old = nodes.get(p.id);
        const index = nodes.size;
        const node: MindNode = { ...old, id: p.id, text: p.text ?? old?.text ?? '',
          x: p.x ?? old?.x ?? 32 + (index % 3) * 296, y: p.y ?? old?.y ?? 36 + Math.floor(index / 3) * 256 };
        const local = picked.get(p.id);
        if (local || p.source) {
          node.asset = local ? await keep(local, assets) : await resolveSource(p.source!);
          newAssets.add(node.asset);
        } else if (p.source === null) delete node.asset;
        nodes.set(p.id, node);
      }
      for (const e of patch.disconnect ?? []) edges.delete(edgeKey(e));
      for (const e of patch.connect ?? []) {
        if (e.from === e.to || !nodes.has(e.from) || !nodes.has(e.to)) throw new Error('Connect two different nodes on this board.');
        edges.set(edgeKey(e), e);
      }
      const board = boardSchema.parse({ ...before, name: patch.name ?? before.name, nodes: [...nodes.values()], connections: [...edges.values()] });
      await saveJsonAtomic(dataFile(dir, patch.id), board);
      committed = board;
      return board;
    } finally {
      const retained = new Set(committed.nodes.map(n => n.asset));
      for (const n of before.nodes) if (n.asset) newAssets.add(n.asset);
      for (const asset of newAssets) if (!retained.has(asset)) await fs.rm(path.join(assets, asset), { force: true }).catch(() => {});
    }
  }

  // Owner and agent go through the same read/merge/rename, even after a rejected batch.
  async function update(root: string, value: MindPatch, picked?: Map<string, string>) {
    const patch = patchSchema.parse(value);
    const real = await projectRoot(root, opts);
    const key = dataFile(await folder(real), patch.id);
    return serialize(key, () => edit(real, patch, picked));
  }
  return {
    async list(root) {
      const dir = await folder(await projectRoot(root, opts));
      let files: string[];
      try { files = await fs.readdir(dir); } catch (err) { if (missing(err)) return []; throw err; }
      const results = [];
      for (const f of files) if (f.endsWith('.json') && boardId.safeParse(f.slice(0, -5)).success) {
        try {
          const { id, name } = await readBoard(dir, f.slice(0, -5));
          results.push({ id, name });
        } catch (err) { if (!missing(err)) throw err; }
      }
      return results.sort((a, b) => a.name.localeCompare(b.name));
    },
    async read(root, id) { return readBoard(await folder(await projectRoot(root, opts)), boardId.parse(id)); },
    update,
    async remove(root, value) {
      const id = boardId.parse(value);
      const dir = await folder(await projectRoot(root, opts));
      const file = dataFile(dir, id);
      await serialize(file, async () => {
        await fs.rm(file, { force: true });
        await fs.rm(path.join(dir, id), { recursive: true, force: true });
      });
    },
    async pick(root, value) {
      const id = boardId.parse(value);
      await this.read(root, id);
      const files = await opts.pick();
      if (!files.length) return this.read(root, id);
      const picked = new Map(files.map(file => [randomUUID() as string, file]));
      return update(root, { id, nodes: [...picked].map(([id, file]) => ({ id, text: path.basename(file).slice(0, 4000) })) }, picked);
    },
    async serve(request) {
      try {
        const q = new URL(request.url).searchParams;
        const real = await projectRoot(q.get('root'), opts);
        const board = boardId.parse(q.get('board'));
        const asset = assetId.parse(q.get('asset'));
        if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
        const dir = await folder(real);
        if (!(await readBoard(dir, board)).nodes.some(n => n.asset === asset)) return new Response(null, { status: 404 });
        const range = request.headers.get('range');
        const res = await opts.fetchFile(pathToFileURL(path.join(dir, board, asset)).href, { method: request.method, headers: range ? { Range: range } : {} });
        const headers = new Headers(res.headers);
        headers.set('Content-Type', mediaTypes[path.extname(asset).slice(1)]!);
        headers.set('X-Content-Type-Options', 'nosniff');
        return new Response(res.body, { status: res.status, headers });
      } catch { return new Response(null, { status: 404 }); }
    },
  };
}
