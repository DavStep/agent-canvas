// What the agents' tools do with a safety level: start_task (the canvas agent) and create_chat
// (a project orchestrator) hand on at most Auto, and set_safety only ever lowers.
import { markBrief } from '../../shared/brief.ts';
import { describe, expect, it, vi } from 'vitest';
import type { SessionProvider } from '../../shared/chat.ts';
import { modeFor, type SafetyLevel } from '../../shared/safety.ts';
import type { Snapshot } from '../../shared/types.ts';
import { session } from '../../web/src/testSession.ts';
import { projectProfile } from '../agent/project.ts';
import { AttachmentStore } from '../agent/taskAttachments.ts';
import { CANVAS_TOOLS, SAFE_TOOL_IDS, type CanvasApi, type TaskRequest } from '../agent/tools.ts';
import { ensureFolderZones } from '../layoutOps.ts';
import { SafetyDesk, type SavedSafety } from './desk.ts';

const NOW = 1_800_000_000_000;

/** A desk over made-up sessions, as main wires it: every tool call below reaches it as an agent. */
function deskOver(cards: Record<string, { provider: SessionProvider; saved: SavedSafety }>) {
  const applied: [string, SafetyLevel][] = [];
  const desk = new SafetyDesk({
    provider: (id) => cards[id]?.provider ?? null,
    coordinator: () => false,
    saved: (id) => cards[id]!.saved,
    save: async (id, patch) => { cards[id]!.saved = { ...cards[id]!.saved, ...patch }; },
    own: async () => null,
    apply: async (id, level) => { applied.push([id, level]); return { safety: level, mode: modeFor(cards[id]!.provider, level, cards[id]!.saved.mode) }; },
  });
  return { desk, applied, cards };
}

function canvas(cards: Parameters<typeof deskOver>[0] = {}) {
  const started: TaskRequest[] = [];
  const { desk, applied } = deskOver(cards);
  const api: CanvasApi = {
    snapshot: (): Snapshot => ({ generatedAt: NOW, demo: false, sessions: [], layout: ensureFolderZones({ version: 1, zones: [], assignments: {} }, []), banners: { claude: null, codex: null } }),
    applyLayout: () => {},
    startSession: async (req) => { started.push(req); return `new-${started.length}`; },
    findFolders: async () => [],
    folderKind: async () => 'dir',
    openSession: () => {},
    keepAttachments: (paths) => new AttachmentStore('/nonexistent/attachments').keep(paths),
    setSafety: (id, level) => desk.change(id, level, 'agent'),
    now: () => NOW,
  };
  const call = (name: string, args: Record<string, unknown>) => CANVAS_TOOLS.find((t) => t.name === name)!.handler(api, args);
  return { call, started, applied, cards };
}

describe('start_task: the canvas agent hands on at most Auto', () => {
  it('Turbo asked as a level starts in Auto, and the agent is told why', async () => {
    const { call, started } = canvas();
    const r = await call('start_task', { folder: '/work/a', prompt: 'Go', safety: 'turbo' });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/It starts in Auto, not Turbo: only the owner can turn Turbo on, with their own click/);
    expect(started[0]).toMatchObject({ safety: 'auto', mode: null });
  });

  it.each([['claude', 'bypassPermissions'], ['codex', 'full-access']])('Turbo asked as a mode (%s %s) is dropped to the provider’s default', async (provider, mode) => {
    const { call, started } = canvas();
    const r = await call('start_task', { folder: '/work/a', prompt: 'Go', provider, mode });
    expect(r.text).toMatch(/not Turbo/);
    expect(started[0]!.mode).toBeNull();
    expect(started[0]!.safety).not.toBe('turbo');
  });

  it('Strict is passed on, with the mode that fits it', async () => {
    const { call, started } = canvas();
    const r = await call('start_task', { folder: '/work/a', prompt: 'Go', safety: 'strict' });
    expect(r.text).not.toMatch(/Turbo/);
    expect(started[0]).toMatchObject({ safety: 'strict', mode: 'default' });
  });

  it('nothing asked: the request is what it was before levels, with no level in it', async () => {
    const { call, started } = canvas();
    await call('start_task', { folder: '/work/a', prompt: 'Go', mode: 'plan' });
    expect(started[0]).toEqual({ provider: null, cwd: '/work/a', model: null, mode: 'plan', text: 'Go' });
  });

  it('the tool’s own schema tells the agent that Turbo is not given', () => {
    const tool = CANVAS_TOOLS.find((t) => t.name === 'start_task')!;
    expect((tool.shape.safety as unknown as { description?: string }).description).toMatch(/"turbo" \(no prompts\) is never given to a session an agent starts/);
  });
});

describe('set_safety: an agent only ever lowers', () => {
  it('lowers a session to Strict without asking the owner', async () => {
    const { call, applied, cards } = canvas({ s1: { provider: 'claude', saved: { mode: 'auto' } } });
    expect(SAFE_TOOL_IDS).toContain('mcp__canvas__set_safety');
    expect(await call('set_safety', { id: 's1', level: 'strict' })).toEqual({ isError: false, text: 's1 is now at Strict.' });
    expect(applied).toEqual([['s1', 'strict']]);
    expect(cards.s1!.saved).toEqual({ mode: 'default', safety: 'strict' });
  });

  it('a raise is refused and nothing changes: to Turbo, and from Strict back to Auto', async () => {
    const { call, applied, cards } = canvas({
      a: { provider: 'claude', saved: { mode: 'auto' } },
      s: { provider: 'codex', saved: { mode: 'auto', safety: 'strict' } },
    });
    for (const [id, level] of [['a', 'turbo'], ['s', 'auto'], ['s', 'turbo']] as const) {
      const r = await call('set_safety', { id, level }).catch((err: Error) => ({ isError: true, text: err.message }));
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/Only the owner can raise a session’s safety level/);
    }
    expect(applied).toEqual([]);
    expect(cards.a!.saved).toEqual({ mode: 'auto' });
    expect(cards.s!.saved).toEqual({ mode: 'auto', safety: 'strict' });
  });
});

describe('create_chat and set_safety: a project orchestrator', () => {
  function project(cards: Parameters<typeof deskOver>[0] = {}) {
    const { desk, applied } = deskOver(cards);
    const actions = {
      folders: async () => ['/work/a'],
      sessions: () => [session({ id: 'worker', cwd: '/work/a' }), session({ id: 'other', cwd: '/different/a' })],
      isOrchestrator: () => false,
      options: vi.fn(), create: vi.fn().mockResolvedValue('new'), send: vi.fn(), rename: vi.fn(), delegated: vi.fn(),
      attachments: async () => [],
      setSafety: (id: string, level: SafetyLevel) => desk.change(id, level, 'agent'),
    };
    const profile = projectProfile({ connection: 'claude-api', folder: '/work/a' }, actions as unknown as Parameters<typeof projectProfile>[1]);
    const call = (name: string, args = {}) => profile.tools.find((t) => t.name === name)!.handler({} as CanvasApi, args);
    return { actions, call, applied, profile };
  }

  it('a worker asked for in Turbo, as a level or as a mode, starts in Auto, and the orchestrator is told', async () => {
    const { actions, call } = project();
    const r = await call('create_chat', { provider: 'claude', title: 'Fast one', prompt: 'Go', safety: 'turbo' });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/It starts in Auto, not Turbo/);
    expect(actions.create.mock.calls[0]![0]).toMatchObject({ safety: 'auto', mode: null });
    await call('create_chat', { provider: 'codex', title: 'Faster', prompt: 'Go', mode: 'full-access' });
    expect(actions.create.mock.calls[1]![0].mode).toBeNull();
    expect(actions.create.mock.calls[1]![0].safety).not.toBe('turbo');
  });

  it('a worker asked for in Strict starts in Strict; one with nothing asked is as before levels', async () => {
    const { actions, call } = project();
    await call('create_chat', { provider: 'claude', title: 'Careful', prompt: 'Go', safety: 'strict' });
    expect(actions.create.mock.calls[0]![0]).toMatchObject({ safety: 'strict', mode: 'default' });
    await call('create_chat', { provider: 'codex', title: 'Plain', prompt: 'Go' });
    expect(actions.create.mock.calls[1]![0]).toEqual({ cwd: '/work/a', provider: 'codex', text: markBrief('Go', { from: 'orchestrator', title: 'Plain' }), model: null, effort: null, mode: null, images: [] });
  });

  it('lowers its own workers, cannot raise them, and cannot touch a chat outside the project', async () => {
    const { call, applied } = project({ worker: { provider: 'claude', saved: { mode: 'auto' } }, other: { provider: 'claude', saved: { mode: 'auto' } } });
    expect((await call('set_safety', { id: 'worker', level: 'turbo' })).isError).toBe(true);
    expect((await call('set_safety', { id: 'other', level: 'strict' })).isError).toBe(true);
    expect(applied).toEqual([]);
    expect(await call('set_safety', { id: 'worker', level: 'strict' })).toMatchObject({ isError: false, text: 'worker is now at Strict.' });
    expect(applied).toEqual([['worker', 'strict']]);
  });

  it('the orchestrator’s prompt says Turbo is the owner’s to give', () => {
    const { profile } = project();
    expect(JSON.stringify(profile)).toMatch(/Turbo/);
  });
});
