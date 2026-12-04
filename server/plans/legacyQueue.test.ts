import { expect, it } from 'vitest';
import type { BoardPlan } from '../../shared/plans.ts';
import type { WorkerAssignment } from '../../shared/types.ts';
import { recoverQueueLinks } from './legacyQueue.ts';

it('recovers only corroborated, step-specific tool acknowledgements for legacy continued workers', () => {
  const plan: BoardPlan = { owner: 'coordinator', title: 'Release', createdAt: 100, updatedAt: 102, steps: [
    { id: '3', title: 'Publish', chat: 'ship', linkedAt: 100 }, { id: '4', title: 'Install', chat: 'mac', linkedAt: 102 },
  ] };
  const ack = (step: string, chat: string, run: string, after: string) =>
    JSON.stringify({ timestamp: new Date(103), type: 'response_item', payload: { type: 'custom_tool_call_output', output: [
      { type: 'input_text', text: `Queued for Checkout (${chat}, run ${run}): it starts by itself once ${after} finished.\nStep ${step} of your plan now follows this chat.` },
    ] } });
  const source = [ack('3', 'ship', 'run-123', 'the first of w1, w2'), ack('4', 'mac', 'run-456', 'plan:run-123')].join('\n');
  const deliveries: WorkerAssignment[] = [{ id: 'run-123', worker: 'ship', origin: plan.owner, at: 400, outcome: 'finished' },
    { id: 'run-456', worker: 'mac', origin: plan.owner, at: 500, outcome: 'finished' }];
  expect(recoverQueueLinks(plan, deliveries, source).steps.map(s => s.queue)).toEqual([
    { id: 'run-123', after: ['w1','w2'], mode: 'any' }, { id: 'run-456', after: ['plan:run-123'], mode: 'all' },
  ]);
  expect(recoverQueueLinks(plan, [], source)).toBe(plan);
  expect(recoverQueueLinks(plan, deliveries, source.replaceAll('custom_tool_call_output', 'message'))).toBe(plan);
  expect(recoverQueueLinks({ ...plan, steps: plan.steps.map(s => ({ ...s, linkedAt: 9000 })) }, deliveries, source).steps.some(s => s.queue)).toBe(false);
});
