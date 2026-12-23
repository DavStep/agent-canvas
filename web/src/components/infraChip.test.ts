import { describe, expect, it } from 'vitest';
import { boardChatKind, infraResult, workflowChatKind } from '../../../shared/chatKind.ts';
import { stepStatus } from '../../../shared/plans.ts';
import { session } from '../testSession.ts';
import { infraStatus, showsInfraChip } from './InfraChip.tsx';

describe('operational chat presentation', () => {
  it('matches bounded operations and keeps feature work full size', () => {
    for (const name of ['Update', 'Update the app', 'npm run update-app', 'Build the app', 'Nightly tests', 'Run the release tests', 'Push all commits', 'Merge-only', 'Release v1.2.3', 'Verify the installed build']) {
      expect(boardChatKind({ name, lastPrompt: null }), name).toBe('infra');
    }
    for (const name of ['Update the app settings screen', 'Build a settings screen', 'Build the app settings screen', 'Fix the install button', 'Write release notes']) {
      expect(boardChatKind({ name, lastPrompt: 'Run tests' }), name).toBe('task');
    }
    expect(boardChatKind({ name: '', lastPrompt: 'Run the tests' })).toBe('infra');
    expect(boardChatKind({ name: 'Run tests', lastPrompt: null, chatKind: 'task' })).toBe('task');
    expect(boardChatKind({ name: 'Run tests', lastPrompt: null, chatKind: 'infra' }, 'task')).toBe('task');
    expect(boardChatKind({ name: 'Old task', state: 'idle', lastPrompt: null }, undefined, 'infra')).toBe('infra');
    expect(boardChatKind({ name: 'Old task', state: 'working', lastPrompt: null }, undefined, 'infra')).toBe('task');
    expect(workflowChatKind('test')).toBe('infra');
    expect(workflowChatKind('implement')).toBeUndefined();
  });

  it('keeps owner requests and blocked prerequisites visible', () => {
    const s = session({ id: 'build', chatKind: 'infra' });
    expect(showsInfraChip(s)).toBe(true);
    expect(showsInfraChip({ ...s, state: 'needs_you', need: 'permission' })).toBe(false);
    expect(showsInfraChip(s, undefined, { kind: 'wait', runId: 'r', prompt: '', status: 'blocked', reason: 'Upstream interrupted', blocked: true })).toBe(false);
  });

  it('a linked plan and its worker use the same reported result', () => {
    const checks = session({ id: 'checks', name: 'Run the tests', lastPrompt: 'Run the tests', chatKind: 'infra' });
    const s = session({ id: 'ship', name: 'Install v1.2.3', lastPrompt: 'Install v1.2.3', chatKind: 'infra' });
    const step = { id: '1', title: 'Ship', chat: s.id };
    expect(infraStatus(s)).toBe('Idle');
    for (const [answer, word, status] of [['Tests passed.', 'Tests passed', 'done'], ['Tests failed.', 'Tests failed', 'failed'], ['Step result: failed: could not install', 'Failed', 'failed']]) {
      const finished = { ...checks, lastAnswer: answer! };
      expect(infraStatus(finished)).toBe(word);
      expect(stepStatus({ ...step, chat: checks.id }, { sessions: [finished] })).toMatchObject({ word, status, chatKind: 'infra' });
    }
    // An install chat is held to installing: its passing tests alone are not the step done.
    expect(stepStatus(step, { sessions: [{ ...s, lastAnswer: 'Tests passed.' }] })).toMatchObject({ status: 'blocked', word: 'Activation unconfirmed', chatKind: 'infra' });
    expect(stepStatus(step, { sessions: [{ ...s, lastAnswer: 'Tests failed.' }] })).toMatchObject({ status: 'failed', word: 'Tests failed' });
    const finished = { ...s, outcome: { kind: 'verified', declared: true, where: { at: 'installed', version: 'v1.2.2' } } } as const;
    expect(stepStatus(step, { sessions: [finished] })).toMatchObject({ status: 'done', word: 'Installed v1.2.2', chatKind: 'infra' });
    expect(infraStatus(finished)).toBe('Installed v1.2.2');
    expect(infraResult({ ...finished, state: 'working' })).toBeUndefined();
    expect(infraResult({ ...s, lastAnswer: 'Tests passed if the owner says so.' })).toBeUndefined();
  });
});
