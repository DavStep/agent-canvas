// Changing a Claude chat's permissions while it runs. Claude Code takes a new mode at once
// (setPermissionMode), except Bypass in a process that was not started for it: checked against
// Claude Code 2.1.330, which refuses with "the session was not launched with
// --dangerously-skip-permissions" and goes on asking. Then the next message starts a process
// that has Bypass, and until the running turn ends Agent canvas allows what it asks for.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatItem, ChatState, ChatUpdate } from '../../../shared/chat.ts';
import type { SafetyLevel } from '../../../shared/safety.ts';
import { SafetyDesk, SafetyRefused } from '../../safety/desk.ts';
import { applyUpdate } from '../chatLog.ts';
import { ClaudeEngine } from './engine.ts';
import { FakeSdk, SESSION_ID as S } from './fakeSdk.ts';
import type { SDKMessage } from './sdk.ts';

const HISTORY = path.resolve(import.meta.dirname, '../../../fixtures/claude/history-basic.jsonl');
const BASH = { command: 'git tag v0.0.0 v0.2.43', description: 'Tag the baseline' };

const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function setup(level: SafetyLevel = 'auto') {
  const sdk = new FakeSdk();
  // As the real Claude Code: Bypass only in a process started for it.
  sdk.refuseBypass = true;
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'ac-claude-live-mode-'));
  homes.push(home);
  const dir = path.join(home, 'projects', '-work-demo');
  await fs.mkdir(dir, { recursive: true });
  await fs.copyFile(HISTORY, path.join(dir, `${S}.jsonl`));
  const engine = new ClaudeEngine({ sdk, now: () => 1795000500000, claudeHome: home, safetyOf: () => level });
  let state: ChatState | null = null;
  const current = (): ChatState => state!;
  const until = async (cond: () => unknown, what = 'condition'): Promise<void> => {
    for (let n = 0; n < 2000; n++) {
      if (cond()) return;
      await new Promise((r) => setImmediate(r));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  /** A chat with a turn running, in the mode its level starts in (or `mode`). */
  const running = async (mode?: string): Promise<void> => {
    state = await engine.open(S, (u: ChatUpdate) => { if (state) state = applyUpdate(state, u); });
    if (mode) await engine.setMode(S, mode);
    await engine.send(S, 'Push it all', []);
    await until(() => current().turn === 'running', 'turn running');
  };
  const finish = async (): Promise<void> => {
    await sdk.last.replay('stream-text.json');
    await until(() => current().turn === 'idle', 'turn idle');
  };
  const notices = (): string[] => current().items.filter((i): i is Extract<ChatItem, { kind: 'notice' }> => i.kind === 'notice').map((i) => i.text);
  const prompts = () => current().items.filter((i): i is Extract<ChatItem, { kind: 'approval' }> => i.kind === 'approval');
  return { sdk, engine, current, until, running, finish, notices, prompts };
}

describe('Claude: the owner raises a running chat to Full access', () => {
  it('keeps the one-task decision separate from an active Bypass process', async () => {
    const { sdk, engine, running, until, prompts } = await setup('turbo');
    await running();
    expect(sdk.last.options.permissionMode).toBe('bypassPermissions');
    const task = { from: '/fixture/source', to: '/fixture/other', task: 'Check layout' };
    const answer = engine.askOwner(S, { title: 'Send one task?', detail: task.task, alwaysLabel: null,
      info: { kind: 'other', projectTask: task } });
    await until(() => prompts().length === 1);
    expect(prompts()[0]).toMatchObject({ status: 'pending', info: { projectTask: task } });
    await engine.answerApproval(S, prompts()[0]!.id, 'deny');
    expect(await answer).toBe('deny');
  });

  it('started in Auto, switched to Bypass mid-turn: the next tool call no longer waits, and the next message starts a Bypass process', async () => {
    const { sdk, engine, current, until, running, finish, notices, prompts } = await setup();
    await running();
    const first = sdk.last;
    expect(first.options.allowDangerouslySkipPermissions).toBeUndefined();

    await engine.setSafety(S, 'turbo');
    // Claude Code refused Bypass; the process is put in Ask so every call that needs a yes
    // comes to the app, which gives it.
    expect(first.calls).toEqual(expect.arrayContaining([['setPermissionMode', 'bypassPermissions'], ['setPermissionMode', 'default']]));
    expect(current()).toMatchObject({ mode: 'bypassPermissions', safety: 'turbo', modeNext: { allowing: true } });
    expect(notices().at(-1)).toMatch(/^Full access: Claude Code can only enter Bypass in a process started for it, so it starts with your next message\. Until this turn ends, Agent canvas allows new routine actions\./);

    const answer = await first.ask('Bash', BASH, { toolUseID: 'toolu_tag' });
    expect(answer).toEqual({ behavior: 'allow', updatedInput: BASH });
    expect(prompts()).toEqual([]);

    // The process reporting the Ask mode the app put it in is not a pick: the menu stays.
    first.emit({ type: 'system', subtype: 'status', status: null, permissionMode: 'default', uuid: 'st-1', session_id: S } as unknown as SDKMessage);
    await new Promise((r) => setTimeout(r, 20));
    expect(current().mode).toBe('bypassPermissions');

    await finish();
    expect(current().modeNext ?? null).toBeNull();
    await engine.send(S, 'And the changelog', []);
    expect(sdk.last).not.toBe(first);
    expect(first.closed).toBe(true);
    expect(sdk.last.options).toMatchObject({ resume: S, permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true });
    expect(current()).toMatchObject({ mode: 'bypassPermissions', safety: 'turbo' });
  });

  it('a prompt that is already waiting stays the owner’s to answer; a question is always shown', async () => {
    const { sdk, engine, current, until, running, prompts } = await setup();
    await running();
    const waiting = sdk.last.ask('Bash', { command: 'rm -rf build' }, { toolUseID: 'toolu_rm' });
    await until(() => prompts().length === 1, 'the prompt');

    await engine.setSafety(S, 'turbo');
    expect(current().modeNext).toEqual({ allowing: true });
    expect(prompts()[0]).toMatchObject({ status: 'pending' });

    // What comes after it follows the pick.
    await expect(sdk.last.ask('Bash', BASH, { toolUseID: 'toolu_tag' })).resolves.toMatchObject({ behavior: 'allow' });
    expect(prompts()).toHaveLength(1);
    void sdk.last.ask('AskUserQuestion', { questions: [{ question: 'Which tag?', header: 'Tag', options: [{ label: 'v0.0.0', description: '' }, { label: 'v0.0.1', description: '' }], multiSelect: false }] }, { toolUseID: 'toolu_q' });
    await until(() => current().items.some((i) => i.kind === 'question'), 'the question');

    // The first is still the owner's, and they may still say no.
    await engine.answerApproval(S, prompts()[0]!.id, 'deny');
    await expect(waiting).resolves.toMatchObject({ behavior: 'deny' });
  });

  it('picked while the process is idle: nothing waits, and the next message starts the Bypass process', async () => {
    const { sdk, engine, current, running, finish, notices } = await setup();
    await running();
    await finish();
    const said = notices().length;
    await engine.setSafety(S, 'turbo');
    expect(current()).toMatchObject({ mode: 'bypassPermissions', safety: 'turbo' });
    expect(current().modeNext ?? null).toBeNull();
    expect(notices()).toHaveLength(said);
    await engine.send(S, 'Go', []);
    expect(sdk.queries).toHaveLength(2);
    expect(sdk.last.options).toMatchObject({ permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true });
  });

  it('a turn Claude Code starts by itself in the old process (a background task reporting back) is still not asked about', async () => {
    const { sdk, engine, current, running, finish, prompts } = await setup();
    await running();
    await engine.setSafety(S, 'turbo');
    await finish();
    const first = sdk.last;
    // No message was sent, so the process is the same one, in Ask, with the app allowing for it.
    await expect(first.ask('Bash', BASH, { toolUseID: 'toolu_bg' })).resolves.toMatchObject({ behavior: 'allow' });
    expect(prompts()).toEqual([]);
    expect(current()).toMatchObject({ mode: 'bypassPermissions', safety: 'turbo' });
    expect(sdk.last).toBe(first);
  });

  it('picking another mode while Bypass waits ends the allowing at once', async () => {
    const { sdk, engine, current, until, running, prompts } = await setup();
    await running();
    await engine.setSafety(S, 'turbo');
    await engine.setMode(S, 'default', 'permissions');
    expect(current()).toMatchObject({ mode: 'default', safety: 'auto' });
    expect(current().modeNext ?? null).toBeNull();
    void sdk.last.ask('Bash', BASH, { toolUseID: 'toolu_tag' });
    await until(() => prompts().length === 1, 'the prompt');
    expect(prompts()[0]).toMatchObject({ status: 'pending' });
  });
});

describe('Claude: other changes reach a running turn at once', () => {
  it('lowering a Bypass process to Auto mid-turn: Claude Code takes it for the next tool call, and asks come to the owner again', async () => {
    const { sdk, engine, current, until, running, prompts } = await setup('turbo');
    await running();
    expect(sdk.last.options).toMatchObject({ permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true });
    await engine.setSafety(S, 'auto');
    expect(sdk.last.calls).toContainEqual(['setPermissionMode', 'auto']);
    expect(current()).toMatchObject({ mode: 'auto', safety: 'auto' });
    expect(current().modeNext ?? null).toBeNull();
    void sdk.last.ask('Bash', BASH, { toolUseID: 'toolu_tag' });
    await until(() => prompts().length === 1, 'the prompt');
  });

  it('a process started for Bypass can go back up mid-turn without waiting', async () => {
    const { sdk, engine, current, running } = await setup('turbo');
    await running();
    await engine.setMode(S, 'default', 'permissions');
    await engine.setSafety(S, 'turbo');
    expect(sdk.last.calls).toEqual(expect.arrayContaining([['setPermissionMode', 'default'], ['setPermissionMode', 'bypassPermissions']]));
    expect(current()).toMatchObject({ mode: 'bypassPermissions', safety: 'turbo' });
    expect(current().modeNext ?? null).toBeNull();
  });

  it('a pick made before the process has reported how it started is not overwritten by that report', async () => {
    const { sdk, engine, current, running, notices } = await setup('turbo');
    sdk.sendsInit = false;
    await running();
    await engine.setSafety(S, 'auto');
    sdk.last.emit(sdk.last.init());
    await new Promise((r) => setTimeout(r, 20));
    expect(current()).toMatchObject({ mode: 'auto', safety: 'auto' });
    expect(notices().some((n) => n.startsWith('Claude Code started in'))).toBe(false);
  });

  it('Auto to Accept edits and to Ask mid-turn are live', async () => {
    const { sdk, engine, current, running } = await setup();
    await running();
    await engine.setMode(S, 'acceptEdits', 'permissions');
    await engine.setMode(S, 'default', 'permissions');
    expect(sdk.last.calls).toEqual(expect.arrayContaining([['setPermissionMode', 'acceptEdits'], ['setPermissionMode', 'default']]));
    expect(current()).toMatchObject({ mode: 'default', safety: 'auto' });
    expect(current().modeNext ?? null).toBeNull();
  });

  it('a mode Claude Code refuses is not shown: the change fails, and the menu and the level stay where they were', async () => {
    const { sdk, engine, current, running } = await setup();
    await running();
    sdk.last.setPermissionMode = async () => { throw new Error('This mode is disabled by policy'); };
    await expect(engine.setMode(S, 'acceptEdits', 'permissions')).rejects.toThrow('This mode is disabled by policy');
    expect(current()).toMatchObject({ mode: 'auto', safety: 'auto' });
    await expect(engine.setSafety(S, 'strict')).rejects.toThrow('This mode is disabled by policy');
    await expect(engine.setSafety(S, 'turbo')).rejects.toThrow('This mode is disabled by policy');
    expect(current()).toMatchObject({ mode: 'auto', safety: 'auto' });
  });
});

describe('Claude: no escalation, as before', () => {
  it('an agent cannot raise a running chat: the desk refuses, and what the turn asks still waits for the owner', async () => {
    const { sdk, engine, current, until, running, prompts } = await setup();
    await running();
    const saved: { safety?: SafetyLevel; mode: string | null } = { safety: 'auto', mode: 'auto' };
    const desk = new SafetyDesk({
      provider: () => 'claude', coordinator: () => false, saved: () => saved,
      save: async (_id, patch) => { Object.assign(saved, patch); },
      own: async () => null,
      apply: async (_id, level) => { await engine.setSafety(S, level); return { safety: current().safety, mode: current().mode }; },
    });
    await expect(desk.change('card', 'turbo', 'agent')).rejects.toBeInstanceOf(SafetyRefused);
    expect(sdk.last.calls.some((c) => c[0] === 'setPermissionMode')).toBe(false);
    expect(current()).toMatchObject({ mode: 'auto', safety: 'auto' });
    void sdk.last.ask('Bash', BASH, { toolUseID: 'toolu_tag' });
    await until(() => prompts().length === 1, 'the prompt');
    expect(prompts()[0]).toMatchObject({ status: 'pending' });
  });
});
