// Synthetic provider boundary for the worker recovery tests. Nothing connects to a live account.
import { vi } from 'vitest';
import type { ChatState } from '../shared/chat.ts';
import { RunStore } from '../server/runs/store.ts';
import { session } from '../web/src/testSession.ts';
import { WorkerTakeovers } from './workerTakeover.ts';

export const interruption = { kind: 'limit' as const, at: 5000, reason: 'Claude usage limit reached', resetsAt: null };
export const checkout = '/work/settings-fix';
export const sourceId = 'claude-worker';

export async function fixture(file: string | null = null) {
  const store = await RunStore.load(file, () => 10000);
  const cards = new Map([
    [sourceId, session({ id: sourceId, name: 'Repair settings', cwd: '/work/app', folder: 'app', owner: 'here',
      state: 'needs_you', need: 'interrupted', interruption })],
    ['qa', session({ id: 'qa', name: 'Verify settings', folder: 'app' })],
  ]);
  const state: ChatState = { sessionId: sourceId, provider: 'claude', owner: 'here', cwd: checkout, title: 'Repair settings',
    items: [
      { kind: 'user', id: 'request', at: 1, images: [], text: 'Fix the settings parser. Preserve existing preferences.' },
      { kind: 'tool', id: 'edit', at: 2, tool: 'edit', name: 'Edit', target: 'settings.ts', diffs: [], status: 'done', output: null, exitCode: null },
      { kind: 'assistant', id: 'progress', at: 3, text: 'The parser now preserves defaults. Next, check migration.', streaming: false },
    ], plan: [{ step: 'Check migration', status: 'pending' }], hasOlder: false, turn: 'idle',
    model: null, models: [], mode: 'default', safety: 'strict', modes: [], banner: null };
  const deps = {
    store, card: (id: string) => cards.get(id), read: async () => state,
    locallyControlled: vi.fn(() => true), busy: vi.fn(() => false), original: vi.fn(async (): Promise<string | null> => null),
    available: vi.fn(async (_cwd: string) => {}), persistSettings: vi.fn(async () => {}),
    accepted: vi.fn(async (_id: string, _key: string) => false),
  };
  const service = new WorkerTakeovers(deps);
  const handlers = service.handlers();
  return { cards, state, deps, service, handlers, store };
}
