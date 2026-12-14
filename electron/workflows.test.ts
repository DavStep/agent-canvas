import { expect, it } from 'vitest';
import { markSubmission } from '../shared/operations.ts';
import type { ChatState } from '../shared/chat.ts';
import { activeWorkflowAttempt } from './workflows.ts';

it('interrupts only a matching workflow attempt, never a later turn in the same chat', () => {
  const state: ChatState = {
    sessionId: 'chat', provider: 'codex', owner: 'here', title: '', cwd: '/work/a', hasOlder: false, turn: 'running',
    model: null, models: [], mode: 'auto', modes: [], banner: null,
    items: [{ kind: 'user', id: 'first', at: 0, text: markSubmission('Review', 'run-first'), images: [] }],
  };
  expect(activeWorkflowAttempt(state, 'run-first')).toBe(true);
  expect(activeWorkflowAttempt({ ...state, turn: 'idle' }, 'run-first')).toBe(false);
  expect(activeWorkflowAttempt({ ...state, owner: 'elsewhere' }, 'run-first')).toBe(false);
  state.items.push({ kind: 'user', id: 'later', at: 1, text: 'Other request', images: [] });
  expect(activeWorkflowAttempt(state, 'run-first')).toBe(false);
});
