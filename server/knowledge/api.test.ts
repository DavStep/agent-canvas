import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleKnowledge, parseKnowledgeRequest, type KnowledgeApiDeps } from './api.ts';
import { KnowledgeStore } from './store.ts';

const j = (...parts: string[]): string => parts.join('');
let tmp: string;
let folder: string;
let deps: KnowledgeApiDeps;
let exported: string | null;
let importText: string | null;

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'knowledge-api-'));
  folder = path.join(tmp, 'proj');
  await fs.mkdir(folder);
  const store = new KnowledgeStore({ dataDir: path.join(tmp, 'data'), project: async (f) => ({ root: f, repo: true }), personal: () => [], now: () => Date.UTC(2026, 10, 29) });
  exported = null; importText = null;
  deps = {
    store, projects: async () => [folder],
    saveExport: async (_name, json) => { exported = json; return path.join(tmp, 'out.json'); },
    openImport: async () => importText,
  };
});
afterEach(async () => { await fs.rm(tmp, { recursive: true, force: true }); });

describe('the knowledge IPC method', () => {
  it('rejects malformed requests and ids that are not file names', () => {
    expect(() => parseKnowledgeRequest({ op: 'nope' })).toThrow(/Not a knowledge request/);
    expect(() => parseKnowledgeRequest({ op: 'delete', folder, id: '../x' })).toThrow();
    expect(() => parseKnowledgeRequest({ op: 'list', folder: 'relative' })).toThrow();
    expect(() => parseKnowledgeRequest({ op: 'list', folder, extra: 1 })).toThrow();
  });

  it('only touches a folder the app knows as a project', async () => {
    await expect(handleKnowledge({ op: 'save', folder: tmp, id: null, draft: { title: 't', tags: [], body: 'b' } }, deps)).rejects.toThrow(/not a project/);
    await expect(fs.readdir(path.join(tmp, '.agent-canvas'))).rejects.toThrow();
  });

  it('adds, edits, pins, opens and deletes as the owner', async () => {
    const r = await handleKnowledge({ op: 'save', folder, id: null, draft: { title: 'Use pnpm', tags: ['tooling'], body: 'Use pnpm.' } }, deps);
    expect(r).toMatchObject({ op: 'saved', id: 'use-pnpm', project: { entries: [{ author: 'owner', unseen: false, source: null }] } });
    const pinned = await handleKnowledge({ op: 'pin', folder, id: 'use-pnpm', pinned: true }, deps);
    expect(pinned).toMatchObject({ project: { entries: [{ pinned: true }] } });
    const list = await handleKnowledge({ op: 'projects' }, deps);
    expect(list).toEqual({ op: 'projects', projects: [{ folder, name: 'proj', entries: 1, unseen: 0 }] });
    const gone = await handleKnowledge({ op: 'delete', folder, id: 'use-pnpm' }, deps);
    expect(gone).toMatchObject({ project: { entries: [] } });
  });

  it('passes a refusal on as its reason', async () => {
    const draft = { title: 'Deploy', tags: [], body: j('AWS key AKIA', 'ABCDEFGHIJKLMNOP') };
    await expect(handleKnowledge({ op: 'save', folder, id: null, draft }, deps)).rejects.toThrow(/^Refused: line 1 contains an AWS access key/);
  });

  it('previews a brief without recording it', async () => {
    await handleKnowledge({ op: 'save', folder, id: null, draft: { title: 'Voice rate', tags: ['voice'], body: 'Keep pitch at 1.' } }, deps);
    const p = await handleKnowledge({ op: 'preview', folder, task: 'change the voice' }, deps);
    expect(p).toMatchObject({ op: 'preview', entries: [{ id: 'voice-rate', pinned: false }] });
    expect((await deps.store.view(folder)).briefs).toEqual([]);
  });

  it('exports, and imports with a scan', async () => {
    await handleKnowledge({ op: 'save', folder, id: null, draft: { title: 'Voice rate', tags: [], body: 'Keep pitch at 1.' } }, deps);
    expect(await handleKnowledge({ op: 'export', folder }, deps)).toEqual({ op: 'exported', file: path.join(tmp, 'out.json'), count: 1 });
    const bundle = JSON.parse(exported!);
    bundle.entries.push({ title: 'Leak', body: j('-----BEGIN ', 'PRIVATE KEY-----'), tags: [] });
    importText = JSON.stringify(bundle);
    const r = await handleKnowledge({ op: 'import', folder }, deps);
    expect(r).toMatchObject({ op: 'imported', added: 1, refused: [{ title: 'Leak', reason: expect.stringMatching(/private key block/) }] });
    importText = 'not json';
    await expect(handleKnowledge({ op: 'import', folder }, deps)).rejects.toThrow(/not an Agent canvas knowledge export/);
  });
});
