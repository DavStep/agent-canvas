import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { SessionsFile } from '../sessionsFile.ts';
import { GlobeChats } from './globeChats.ts';
import { codexAgentOptions, type CodexCanvasAgent } from './codex.ts';

it('binds concurrent first messages once, keeps connections separate, and resumes after restart', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'globe-chats-'));
  try {
    const file = path.join(dir, 'sessions.json');
    const chats = new GlobeChats(await SessionsFile.load(file));
    const create = vi.fn(async () => 'first');
    const resume = vi.fn(async (_id: string) => {});
    await Promise.all([1,2,3].map(() => chats.send('codex-login', () => [], create, resume)));
    expect(create).toHaveBeenCalledTimes(1);
    expect(resume.mock.calls).toEqual([['first'], ['first']]);
    const legacy = { connection: 'codex-api' as const, id: 'earlier', startedAt: 1, lastAt: 2, name: '' };
    await chats.send('codex-api', () => [legacy], create, resume);
    expect(resume).toHaveBeenLastCalledWith('earlier');
    const reboot = new GlobeChats(await SessionsFile.load(file));
    expect(reboot.current('codex-login')).toBe('first');
    expect(reboot.current('codex-api')).toBe('earlier');
    expect(reboot.current('claude-api')).toBeUndefined();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('keeps the API credential helper out of subscription start and resume', () => {
  const agent = { cwd:'/agent/codex-api', loginCwd:'/agent/codex-login', auth:{ command:'key-helper',args:[] } } as unknown as CodexCanvasAgent;
  for (const start of [true, false]) {
    const login = codexAgentOptions(agent, agent.loginCwd!, start);
    expect(login).toMatchObject({ modelProvider: 'openai', config: {}, developerInstructions: expect.any(String) });
    expect(JSON.stringify(login)).not.toContain('key-helper');
    expect(codexAgentOptions(agent, agent.cwd, start)).toMatchObject({ modelProvider: 'canvas_openai' });
  }
});
