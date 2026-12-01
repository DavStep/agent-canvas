// Invented sessions, runs and plans for the plans preview page and its browser test. Round 0 has a
// step in progress, one waiting on the owner and one queued; "Advance" (round 1) finishes the
// build and moves the next step on, so a status change can be seen.
import type { BoardPlan, PlanContext } from '../../../shared/plans.ts';
import type { RunView } from '../../../shared/runs.ts';
import { session } from '../testSession.ts';

export const PREVIEW_NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const T = (min: number) => PREVIEW_NOW - min * 60_000;

const run = (id: string, status: RunView['status'], reason: string): RunView => ({
  id, target: { kind: 'new', cwd: '/work/app', provider: 'claude', model: null, effort: null, mode: null, title: id },
  node: `plan:${id}`, folder: 'app', edges: [], mode: 'all', prompt: '', handOff: false, by: 'orchestrator', createdAt: T(30), status, reason,
});

export function previewContext(round: number): PlanContext {
  const later = round > 0;
  return {
    sessions: [
      session({ id: 'orch', name: 'Project orchestrator', state: 'idle', stateSince: T(28), lastPromptAt: T(30) }),
      session({ id: 'w-analyse', name: 'Analyse planning', state: 'idle', stateSince: T(20), lastPromptAt: T(29), outcome: { kind: 'answer', declared: true } }),
      later
        ? session({ id: 'w-build', name: 'Plan tool', state: 'needs_you', need: 'reply', stateSince: T(1), lastPromptAt: T(29), outcome: { kind: 'verified', declared: true, where: { at: 'branch', branch: 'feat/board-plans' } } })
        : session({ id: 'w-build', name: 'Plan tool', state: 'working', stateSince: T(29), lastPromptAt: T(29), activity: 'Running npm test' }),
      later
        ? session({ id: 'w-ui', name: 'Checklist UI', state: 'working', stateSince: T(1), lastPromptAt: T(29), activity: 'Editing plans.css' })
        : session({ id: 'w-ui', name: 'Checklist UI', state: 'needs_you', need: 'permission', stateSince: T(3), lastPromptAt: T(29) }),
      session({ id: 'w-login', name: 'Fix login', state: 'idle', stateSince: T(50), lastPromptAt: T(58), outcome: { kind: 'verified', declared: true, where: { at: 'main' } } }),
      session({ id: 'w-notes', name: 'Release notes', state: 'needs_you', need: 'interrupted', stateSince: T(40), lastPromptAt: T(55),
        interruption: { kind: 'limit', reason: 'Usage limit reached', at: T(40), resetsAt: T(-60) } }),
    ],
    runs: [run('run-merge', 'waiting', 'Waiting for Plan tool and Checklist UI'), run('run-publish', 'blocked', 'Blocked: Release notes was interrupted')],
  };
}

export function previewPlans(_round: number): BoardPlan[] {
  return [
    { owner: 'orch', title: 'Board plans with a live checklist', createdAt: T(30), updatedAt: T(1), steps: [
      { id: '1', title: "Analyse Claude's planning and task list", chat: 'w-analyse', linkedAt: T(29) },
      { id: '2', title: 'Build set_plan and update_plan', chat: 'w-build', linkedAt: T(29) },
      { id: '3', title: 'Checklist on the card and in the chat', chat: 'w-ui', linkedAt: T(29) },
      { id: '4', title: 'Merge to main with tests green', chat: 'plan:run-merge', linkedAt: T(29) },
      { id: '5', title: 'Test-build screenshots', set: 'pending' },
    ] },
    { owner: 'orch-2', title: 'Hostly release', createdAt: T(60), updatedAt: T(40), steps: [
      { id: '1', title: 'Fix the login redirect', chat: 'w-login', linkedAt: T(59) },
      { id: '2', title: 'Write the release notes', chat: 'w-notes', linkedAt: T(56) },
      { id: '3', title: 'Publish the release', chat: 'plan:run-publish', linkedAt: T(56) },
      { id: '4', title: 'Migrate the old settings', set: 'skipped' },
    ] },
  ];
}
