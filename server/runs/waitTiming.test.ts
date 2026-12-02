import { expect, it } from 'vitest';
import { WaitTiming } from './waitTiming.ts';
import { evaluate } from './evaluate.ts';
import type { QueuedRun } from '../../shared/runs.ts';
import { session } from '../../web/src/testSession.ts';

it('uses observed scheduler gates, separates causes, excludes sleep and time before observation', () => {
  const wait = new WaitTiming();
  const target = { kind: 'session' as const, id: 'destination' };
  const run: QueuedRun = { id: 'r', target, after: ['up'], mode: 'all', state: 'waiting', createdAt: 0, by: 'orchestrator', prompt: 'Run', handOff: false };
  function sample(now: number, working: boolean, permission: boolean, cap: boolean) {
    const up = session({ id: 'up', state: working ? 'working' : 'idle', stateSince: 5000 });
    const destination = session({ id: 'destination', folder: 'project', state: permission ? 'needs_you' : 'idle', need: permission ? 'permission' : null });
    const busy = session({ id: 'busy', folder: 'project', state: 'working' });
    const r = evaluate({ runs: [run], sessions: [up, destination, busy], now, maxRunning: cap ? {project: 1} : {} });
    wait.observe('r', r.phases.get('r'), now);
  }
  sample(5000, true, false, false);
  sample(7000, false, true, false);
  sample(9000, false, false, true);
  sample(12000, false, false, true);
  sample(30000, false, false, false);
  expect(wait.finish('r', 0, 31000, 'destination')).toEqual({
    dependency: 2000, ready: 5000, unknown: 24000,
    causes: { approval: 2000, capacity: 3000, other: 0 }, destination: 'destination',
  });
});
