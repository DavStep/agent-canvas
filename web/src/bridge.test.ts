import { expect, it } from 'vitest';
import type { Snapshot } from '../../shared/types.ts';
import { mergeSnapshot } from './bridge.ts';
import { session } from './testSession.ts';

const first: Snapshot = {
  demo: true, sequence: 5, generatedAt: 1, layout: { version: 1, zones: [], assignments: {} },
  banners: { claude: null, codex: null },
  sessions: [session({ id: 'a' }), session({ id: 'b', state: 'working' }), session({ id: 'c' })],
};

it('shares only unchanged sessions by id, preserving the new order and dropping removed sessions', () => {
  const next = structuredClone(first);
  next.sessions.pop();
  next.sessions.reverse();
  next.sessions[0]!.activity = 'Reading';
  next.sessions.push(session({ id: 'd' }));
  const merged = mergeSnapshot(first, next);
  expect(merged).toEqual(next);
  expect(merged.sessions[1]).toBe(first.sessions[0]);
  expect(merged.sessions[0]).toBe(next.sessions[0]);
  expect(mergeSnapshot(merged, { ...first, sequence: 4 })).toBe(merged);
});

it('keeps nested updates and removed optional fields on cloned snapshots', () => {
  const prev = structuredClone(first);
  prev.sessions[0]!.look = [{ kind: 'image', path: 'a.png' }];
  prev.sessions[1]!.effort = 'high';
  const next = structuredClone(prev);
  next.sessions[0]!.look![0]!.path = 'b.png';
  delete next.sessions[1]!.effort;
  next.sessions[2]!.recentSteps = [];
  const merged = mergeSnapshot(prev, next);
  expect(merged).toStrictEqual(next);
  for (const [i, card] of merged.sessions.entries()) expect(card).toBe(next.sessions[i]);
});
