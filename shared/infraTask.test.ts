import { describe, expect, it } from 'vitest';
import { canFoldInfra, infraTaskResult } from './infraTask.ts';
import { session } from '../web/src/testSession.ts';

const ship = session({ id: 'ship', name: 'Publish and install', chatKind: 'infra', stateSince: 220,
  lastPromptAt: 100, completedAt: 200, outcome: { kind: 'verified', declared: true, where: { at: 'released', version: 'v0.1.10' } } });
const verify = session({ id: 'verify', name: 'Run tests', stateSince: 200, lastAnswer: 'Tests passed.' });

describe('finished infrastructure tasks', () => {
  it('requires the requested stage both standalone and when a plan asks for more', () => {
    expect(infraTaskResult(ship)).toMatchObject({ status: 'pending', word: 'Released v0.1.10 · install pending' });
    expect(infraTaskResult({ ...ship, name: 'Publish' })).toMatchObject({ status: 'done', word: 'Released v0.1.10' });
    expect(infraTaskResult({ ...ship, name: 'Publish' }, { status: 'pending', word: 'install pending' })?.status).toBe('pending');
    expect(infraTaskResult({ ...ship, outcome: { ...ship.outcome!, where: { at: 'installed', version: 'v0.1.10' } } })?.status).toBe('done');
  });
  it('uses the installed app version for release plus update jobs and respects release-only requests', () => {
    const task = { ...ship, name: 'Push all, new versioning, changelog and update the app' };
    expect(infraTaskResult(task, undefined, undefined, '0.1.9')?.word).toBe('Released v0.1.10 · install pending');
    expect(infraTaskResult(task, undefined, undefined, '0.1.10')?.word).toBe('Activation unconfirmed');
    const activated = { status: 'done' as const, word: 'Installed v0.1.10', installerTurnAt: 200 };
    expect(infraTaskResult(task, activated)?.word).toBe('Installed v0.1.10');
    expect(infraTaskResult({ ...task, lastPromptAt: 300 }, activated)?.status).not.toBe('done');
    expect(infraTaskResult({ ...ship, name: 'Release', lastPrompt: 'Release only. Do not install.' })?.status).toBe('done');
  });
  it('keeps failed checks, blocked outcomes and idle chats with no success evidence', () => {
    expect(infraTaskResult({ ...ship, lastAnswer: 'Tests failed.' })?.status).toBe('failed');
    expect(infraTaskResult({ ...verify, outcome: { kind: 'blocked', declared: true } })?.status).toBe('blocked');
    expect(infraTaskResult({ ...verify, lastAnswer: null })).toBeUndefined();
    expect(infraTaskResult({ ...verify, lastAnswer: null, outcome: { kind: 'unverified', declared: true,
      where: { at: 'main' } } })?.status).toBe('needs_you');
  });
  it('folds a seen successful turn, and reveals new prompts before a working snapshot', () => {
    const ok = infraTaskResult(verify);
    expect(canFoldInfra(verify, ok)).toBe(true);
    for (const need of ['reply', 'permission', 'question'] as const) expect(canFoldInfra({ ...verify, state: 'needs_you', need }, ok)).toBe(false);
    expect(canFoldInfra({ ...verify, state: 'working' }, ok)).toBe(false);
    expect(canFoldInfra(verify, ok, 201)).toBe(false);
    expect(canFoldInfra({ ...verify, lastPromptAt: 201 }, ok)).toBe(false);
  });
});

it('shows a quiet stop ahead of old linked warnings but leaves active owner requests intact', () => {
  const stopped = { ...ship, stopped: true as const };
  const result = infraTaskResult(stopped, { status: 'needs_you', word: 'Needs check' });
  expect(result).toEqual({ status: 'pending', word: 'Stopped' });
  expect(canFoldInfra(stopped, result)).toBe(false);
  expect(infraTaskResult({ ...stopped, state: 'needs_you', need: 'permission' })).toBeUndefined();
  expect(infraTaskResult({ ...stopped, interruption: { kind: 'killed', reason: 'lost', at: 220, resetsAt: null } })).toBeUndefined();
});
