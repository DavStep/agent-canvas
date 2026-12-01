import { stripBrief } from '../../shared/brief.ts';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { session } from '../../web/src/testSession.ts';
import { projectProfile } from '../agent/project.ts';
import { AttachmentStore } from '../agent/taskAttachments.ts';
import { CANVAS_TOOLS, type CanvasApi } from '../agent/tools.ts';
import type { Snapshot } from '../../shared/types.ts';
import { withKnowledge, type KnowledgeHook } from './hook.ts';
import { KnowledgeStore } from './store.ts';
import { BLOCK_HEAD } from './brief.ts';

const j = (...parts: string[]): string => parts.join('');
let tmp: string;
let folder: string;
let hook: KnowledgeHook;
let store: KnowledgeStore;

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'knowledge-hook-'));
  folder = path.join(tmp, 'proj');
  await fs.mkdir(folder);
  store = new KnowledgeStore({ dataDir: path.join(tmp, 'data'), project: async (f) => ({ root: f, repo: true }), personal: () => [], now: () => Date.UTC(2026, 10, 29) });
  hook = { store, changed: vi.fn() };
  await store.save(folder, null, { title: 'Migrations need a backup', tags: ['database'], body: 'Snapshot first.', author: 'owner' });
  await store.save(folder, null, { title: 'Read AGENTS.md first', body: 'It has the rules.', author: 'owner', pinned: true });
});
afterEach(async () => { await fs.rm(tmp, { recursive: true, force: true }); });

describe('withKnowledge', () => {
  it('appends the block after the brief and records it', async () => {
    const b = await withKnowledge(hook, folder, 'Add a database migration', 'orchestrator');
    expect(b.text.startsWith('Add a database migration\n\n' + BLOCK_HEAD)).toBe(true);
    expect(b.text).toContain('Migrations need a backup');
    await b.attach('orch-1');
    expect((await store.view(folder)).briefs[0]).toMatchObject({ id: b.briefId, session: 'orch-1', role: 'orchestrator' });
  });
  it('leaves the brief alone without a store, or when the store fails', async () => {
    expect((await withKnowledge(undefined, folder, 'task', 'worker')).text).toBe('task');
    const broken = { store: { brief: () => Promise.reject(new Error('disk')) } as unknown as KnowledgeStore };
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    expect((await withKnowledge(broken, folder, 'task', 'worker')).text).toBe('task');
    write.mockRestore();
  });
});

describe('the orchestrator', () => {
  const tmpStore = () => new AttachmentStore(path.join(tmp, 'attachments'));
  function setup() {
    const actions = {
      folders: async () => [folder],
      sessions: () => [session({ id: 'w1', cwd: folder }), session({ id: 'orch', cwd: folder })],
      isOrchestrator: (id: string) => id === 'orch',
      options: vi.fn(), create: vi.fn().mockResolvedValue('new-chat'), send: vi.fn(), rename: vi.fn(), delegated: vi.fn(),
      attachments: (paths: string[]) => tmpStore().keep(paths),
      knowledge: hook,
      orchestratorId: () => 'orch',
    };
    const profile = projectProfile({ connection: 'claude-api', folder }, actions);
    const call = (name: string, args = {}) => profile.tools.find(t => t.name === name)!.handler({} as CanvasApi, args);
    return { actions, call, profile };
  }

  it("gives each new worker the matching entries and records the worker's chat", async () => {
    const { call, actions } = setup();
    await call('create_chat', { provider: 'claude', title: 'Migration', prompt: 'Write the orders database migration' });
    const text: string = actions.create.mock.calls[0]![0].text;
    expect(stripBrief(text).startsWith('Write the orders database migration\n\n' + BLOCK_HEAD)).toBe(true);
    expect(text).toContain('Read AGENTS.md first [pinned · owner');
    expect(text).toContain('Migrations need a backup');
    expect(text).toMatch(/source: brief:k[0-9a-f]{8}/);
    const view = await store.view(folder);
    expect(view.briefs[0]).toMatchObject({ role: 'worker', session: 'new-chat', task: 'Write the orders database migration' });
  });

  it('saves a lesson as agent-written with its source, and refuses a secret', async () => {
    const { call, profile } = setup();
    expect(profile.prompt).toMatch(/save_knowledge/);
    const ok = await call('save_knowledge', { title: 'Run e2e alone', body: 'The e2e tests share a port.', tags: ['e2e'], sourceSession: 'w1' });
    expect(ok.isError).toBe(false);
    expect(ok.text).toMatch(/Saved "Run e2e alone"/);
    expect((await store.view(folder)).entries.find((e) => e.id === 'run-e2e-alone')).toMatchObject({ author: 'agent', source: 'session:w1', session: 'w1', unseen: true });
    const own = await call('save_knowledge', { title: 'Mine', body: 'Orchestrator lesson.' });
    expect((await store.load(folder)).entries.find((e) => e.id === 'mine')!.source).toBe('session:orch');
    expect(own.isError).toBe(false);
    expect((await call('save_knowledge', { title: 'x', body: 'y', sourceSession: 'elsewhere' })).isError).toBe(true);
    const bad = await call('save_knowledge', { title: 'Deploy', body: j('NPM_TOKEN=', 'npm_', 'a'.repeat(36)) });
    expect(bad).toMatchObject({ isError: true, text: expect.stringMatching(/^Refused: line 1 contains/) });
    expect(JSON.parse((await call('search_knowledge', { query: 'e2e port' })).text)[0]).toMatchObject({ title: 'Read AGENTS.md first', pinned: true });
  });
});

describe('the canvas agent', () => {
  const api = (): CanvasApi => ({
    snapshot: () => ({ layout: { zones: [{ id: 'folder:proj', name: 'proj', kind: 'folder', folder: 'proj', path: folder, x: null, y: null, hueIndex: 0 }] }, sessions: [session({ id: 's9', cwd: folder })], agent: session({ id: 'agent-1' }), banners: {} }) as unknown as Snapshot,
    folderKind: async (p: string) => (p === folder ? 'dir' : 'missing'),
    knowledge: hook,
    now: Date.now,
  }) as unknown as CanvasApi;
  const tool = (name: string) => CANVAS_TOOLS.find((t) => t.name === name)!;

  it('saves by zone or folder, with itself or the named session as the source', async () => {
    const r = await tool('save_knowledge').handler(api(), { zoneId: 'folder:proj', title: 'Owner prefers short reports', body: 'Keep reports to a few lines.' });
    expect(r.isError).toBe(false);
    expect((await store.load(folder)).entries.find((e) => e.id === 'owner-prefers-short-reports')!.source).toBe('session:agent-1');
    await tool('save_knowledge').handler(api(), { folder, title: 'From a worker', body: 'Learned there.', sourceSession: 's9' });
    expect((await store.load(folder)).entries.find((e) => e.id === 'from-a-worker')!.source).toBe('session:s9');
    expect((await tool('save_knowledge').handler(api(), { folder: '/nope', title: 'x', body: 'y' })).isError).toBe(true);
    expect((await tool('save_knowledge').handler(api(), { title: 'x', body: 'y' })).isError).toBe(true);
    const list = JSON.parse((await tool('search_knowledge').handler(api(), { folder })).text);
    expect(list.length).toBe(4);
  });
});
