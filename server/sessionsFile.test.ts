import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionsFile } from './sessionsFile.ts';

const homes: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(homes.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function dataHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ac-data-'));
  homes.push(dir);
  return path.join(dir, '.agent-canvas');
}

describe('SessionsFile', () => {
  it('publishes launch settings immediately and retains a newer change made during the save', async () => {
    const file = path.join(await dataHome(), 'sessions.json');
    const sessions = await SessionsFile.load(file);
    const launch = sessions.recordStarted({ id: 'one', provider: 'claude', cwd: '/work', startedAt: 1 },
      { model: 'first', effort: 'high', mode: 'default', safety: 'strict' });
    expect(sessions.settings('one').safety).toBe('strict');
    await Promise.all([launch, sessions.setSettings('one', { model: 'second', effort: 'medium' })]);
    expect((await SessionsFile.load(file)).settings('one')).toMatchObject({ model: 'second', effort: 'medium', safety: 'strict' });
  });

  it('retains Strict through settings eviction and reload', async () => {
    const home = await dataHome();
    const file = path.join(home, 'sessions.json');
    const settings = Object.fromEntries(Array.from({ length: 1000 }, (_, i) =>
      ['chat-' + i, { model: null, mode: 'default', ...(i === 0 && { safety: 'strict' }) }]));
    await fs.mkdir(home);
    await fs.writeFile(file, JSON.stringify({ version: 1, started: [], settings }));
    const sessions = await SessionsFile.load(file);
    await sessions.setSettings('new', { model: 'opus' });
    await sessions.setSettings('another', { model: 'opus' });
    const reopened = await SessionsFile.load(file);
    expect(reopened.settings('chat-0')).toMatchObject({ safety: 'strict', mode: 'default' });
    expect(reopened.settings('chat-1').mode).toBeNull();
  });

  it('round-trips started sessions and per-session model/mode', async () => {
    const file = path.join(await dataHome(), 'sessions.json');
    const one = await SessionsFile.load(file);
    expect(one.started()).toEqual([]);
    expect(one.settings('s1')).toEqual({ model: null, mode: null });
    await one.recordStarted({ id: 'codex:t1', provider: 'codex', cwd: '/work/a', startedAt: 1790000000000 });
    await one.setSettings('codex:t1', { model: 'demo-large', chatKind: 'infra' });
    await one.setSettings('codex:t1', { mode: 'full-access' });
    await one.setSettings('s2', { mode: 'plan' });

    const two = await SessionsFile.load(file);
    expect(two.started()).toEqual([{ id: 'codex:t1', provider: 'codex', cwd: '/work/a', startedAt: 1790000000000 }]);
    expect(two.settings('codex:t1')).toEqual({ model: 'demo-large', mode: 'full-access', chatKind: 'infra' });
    expect(two.settings('s2')).toEqual({ model: null, mode: 'plan' });
  });

  it('restores the orchestrator identity and connection without assigning the role to other chats in its folder', async () => {
    const file = path.join(await dataHome(), 'sessions.json');
    const sessions = await SessionsFile.load(file);
    const project = { folder: '/work/a', connection: 'codex-api', id: 'codex:coordinator' } as const;
    await sessions.recordProject(project);
    const second = { ...project, id: 'secondary', connection: 'claude-login' as const, profile: 'claude-opus-5-5|medium' };
    await sessions.recordProject(second);
    await sessions.recordStarted({ cwd: project.folder, id: 'other', startedAt: 1, provider: 'claude' });
    const restored = await SessionsFile.load(file);
    expect(restored.project(project.folder)).toEqual(project);
    expect(restored.projectChats()).toEqual({ '/work/a': project.id });
    expect(restored.role(second.id)).toEqual(second);
    expect(restored.conversations()).toEqual([project, second]);
    expect(restored.role(project.id)).toEqual(project);
    expect(restored.role('other')).toBeUndefined();
    expect(restored.project('/another/a')).toBeUndefined();
  });

  it('reconciles primaries across checkout aliases and retains independent history after switching and reloading', async () => {
    const home = await dataHome();
    const checkoutHome = path.dirname(home);
    const real = path.join(checkoutHome, 'app');
    const alias = path.join(checkoutHome, 'previous-checkout');
    const other = path.join(checkoutHome, 'unrelated', 'app');
    const missing = path.join(checkoutHome, 'missing', 'app');
    await fs.mkdir(real, { recursive: true });
    await fs.mkdir(other, { recursive: true });
    await fs.symlink(real, alias);
    const root = await fs.realpath(real);
    const unrelated = await fs.realpath(other);
    const file = path.join(home, 'sessions.json');
    const sessions = await SessionsFile.load(file);
    const old = { folder: root, connection: 'claude-login', id: 'claude' } as const;
    const current = { folder: alias, connection: 'codex-login', id: 'codex:current' } as const;
    const alternate = { ...old, folder: alias, id: 'acp:alternate', profile: 'model|high' };
    await sessions.recordProject(old);
    await sessions.recordProject(current);
    await sessions.recordProject(alternate);
    await sessions.recordProject({ ...old, folder: unrelated, id: 'elsewhere' });
    await sessions.recordProject({ ...old, folder: missing, id: 'offline' });
    await sessions.recordStarted({ id: current.id, cwd: alias, provider: 'codex', startedAt: 1 });

    const repaired = await SessionsFile.load(file);
    expect(repaired.project(root)).toEqual({ ...current, folder: root, registeredFolder: alias });
    expect(repaired.projectChats()).toEqual({ [root]: current.id, [unrelated]: 'elsewhere', [missing]: 'offline' });
    expect(repaired.role(old.id)).toEqual({ ...old, superseded: true });
    expect(repaired.role(alternate.id)).toEqual({ ...alternate, folder: root, registeredFolder: alias });
    expect(repaired.startedIn(current.id)).toBe(alias);
    expect(repaired.switches()).toEqual([]);
    await expect(repaired.moveProject(old.id, current)).rejects.toThrow(/orchestrator/);

    expect(repaired.project(alias)).toEqual(repaired.project(root));
    expect((await SessionsFile.load(file)).project(alias)?.id).toBe(current.id);
    await fs.unlink(alias);
    await fs.symlink(other, alias);
    await repaired.moveProject(current.id, { id: 'next', connection: 'claude-login' });
    const reboot = await SessionsFile.load(file);
    expect(reboot.project(root)?.id).toBe('next');
    expect(reboot.project(alias)).toBeUndefined();
    expect(reboot.role(current.id)).toMatchObject({ folder: root, continuedIn: 'next' });
    expect(reboot.role(old.id)).toEqual(repaired.role(old.id));
    expect(reboot.conversations()).toHaveLength(6);
  });

  it('moves a project orchestrator to another subscription and keeps the conversation it left', async () => {
    const file = path.join(await dataHome(), 'sessions.json');
    const sessions = await SessionsFile.load(file);
    await sessions.recordProject({ folder: '/work/a', connection: 'codex-login', id: 'codex:t1' });
    await sessions.recordProject({ folder: '/work/a', connection: 'claude-login', id: 'alt', profile: 'claude-opus-5-5|high' });
    await sessions.moveProject('codex:t1', { id: 'acp:r1', connection: 'claude-login', agent: 'claude-work' });
    await sessions.recordSwitch({ slot: '/work/a', from: 'codex:t1', to: 'acp:r1', at: 5, fromName: 'Codex subscription', toName: 'Claude · Work', carried: 'brief' });
    const restored = await SessionsFile.load(file);
    expect(restored.project('/work/a')).toEqual({ id: 'acp:r1', folder: '/work/a', connection: 'claude-login', agent: 'claude-work' });
    expect(restored.projectChats()).toEqual({ '/work/a': 'acp:r1' });
    // The conversation it left is still an orchestrator's (its tools come back when reopened).
    expect(restored.role('codex:t1')).toEqual({ folder: '/work/a', connection: 'codex-login', id: 'codex:t1', continuedIn: 'acp:r1' });
    expect(restored.switches()).toEqual([expect.objectContaining({ from: 'codex:t1', to: 'acp:r1', carried: 'brief' })]);
    // Only the main conversation moves; another model's one keeps its own way.
    await expect(restored.moveProject('alt', { id: 'x', connection: 'codex-login' })).rejects.toThrow(/orchestrator/);
    // Moving back to the conversation it left makes that one the orchestrator again.
    await restored.moveProject('acp:r1', { id: 'codex:t1', connection: 'codex-login' });
    expect(restored.project('/work/a')).toEqual({ id: 'codex:t1', folder: '/work/a', connection: 'codex-login' });
    expect(restored.role('acp:r1')).toMatchObject({ continuedIn: 'codex:t1' });
    expect(restored.conversations().filter(c => c.id === 'codex:t1')).toHaveLength(1);
  });

  it('keeps the canvas agent\'s conversation per backend, named profiles included, and forgets one it left', async () => {
    const file = path.join(await dataHome(), 'sessions.json');
    const sessions = await SessionsFile.load(file);
    await sessions.recordGlobeChat('codex-login', 'codex:t1');
    await sessions.recordGlobeChat('claude-login|claude-work', 'acp:r1');
    await sessions.dropGlobeChat('codex-login');
    const restored = await SessionsFile.load(file);
    expect(restored.globeChats()).toEqual({ 'claude-login|claude-work': 'acp:r1' });
    expect(restored.globeChat('claude-login|claude-work')).toBe('acp:r1');
  });

  it('refuses a file naming an unknown backend rather than reading it wrong', async () => {
    const home = await dataHome();
    await fs.mkdir(home, { recursive: true });
    const file = path.join(home, 'sessions.json');
    await fs.writeFile(file, JSON.stringify({ version: 1, started: [], settings: {}, globeChats: { 'claude-api|work': 'x' } }));
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    expect((await SessionsFile.load(file)).globeChats()).toEqual({});
  });

  it('torn file → empty, not a crash', async () => {
    const home = await dataHome();
    await fs.mkdir(home, { recursive: true });
    const file = path.join(home, 'sessions.json');
    await fs.writeFile(file, '{"version":1,"started":[{"id":"s1","prov');
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const loaded = await SessionsFile.load(file);
    expect(loaded.started()).toEqual([]);
    expect(loaded.settings('s1')).toEqual({ model: null, mode: null });
    await loaded.setSettings('s1', { model: 'opus' });
    expect((await SessionsFile.load(file)).settings('s1')).toEqual({ model: 'opus', mode: null });
  });

  it('0600', async () => {
    const home = await dataHome();
    const file = path.join(home, 'sessions.json');
    await (await SessionsFile.load(file)).setSettings('s1', { mode: 'plan' });
    expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
    expect((await fs.stat(home)).mode & 0o777).toBe(0o700);
  });

  it('without a file (demo mode) it keeps settings in memory and writes nothing', async () => {
    const memory = await SessionsFile.load(null);
    await memory.setSettings('s1', { model: 'opus' });
    expect(memory.settings('s1')).toEqual({ model: 'opus', mode: null });
  });
});
