// Invented pre-upgrade plan. Two rows follow one worker, only the second
// names the assignment. No passing check followed the change.
import type { BoardPlan } from '../../../shared/plans.ts';
import type { WorkerAssignment } from '../../../shared/types.ts';
import { session } from '../testSession.ts';

export function reviewFixture() {
  const operation = { id: 'operation', chat: 'orch', title: 'Animation tools for Studio projects' };
  const plan: BoardPlan = { owner: 'orch', title: operation.title, operation, createdAt: 1000, updatedAt: 3000,
    steps: [
      { id: '1', title: 'Check which animation tools Studio agents can discover today', chat: 'worker', linkedAt: 1000 },
      { id: '2', title: 'Enable and test image-to-animation tools across Studio projects', chat: 'worker', linkedAt: 3000, assignmentId: 'assignment' },
    ] };
  const receipt: WorkerAssignment = { id: 'assignment', origin: 'orch', operation, worker: 'worker', at: 3000,
    outcome: 'finished', evidence: { completedAt: 18000, outcome: { kind: 'unverified', declared: true } } };
  const worker = session({ id: 'worker', provider: 'codex', providerTurnId: 'turn', lastPromptAt: 3000, stateSince: 19000,
    state: 'needs_you', need: 'reply', lastPrompt: '<!-- canvas-result assignment -->\nEnable the tools.',
    lastAnswer: 'Enabled the animation tools.', outcome: receipt.evidence!.outcome });
  const sessions = [session({ id: 'orch', name: 'Orchestrator', stateSince: 5000, lastPromptAt: 1000 }), worker];
  return { plan, receipt, worker, sessions };
}
