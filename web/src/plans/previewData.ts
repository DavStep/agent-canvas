// Invented sessions, runs and plans for the plans preview page and its browser test. Round 0 has a
// step in progress, one waiting on the owner and one queued, an install step whose chat only
// released v0.1.10 while this Mac runs v0.1.9, and a finished plan; "Advance" (round 1) finishes the
// build, moves the next step on and installs (the Mac now runs v0.1.10), so a status change and a plan settling can be seen. Times are relative to page load,
// as a finished plan's folding follows the real clock.
import type { BoardPlan, PlanContext } from '../../../shared/plans.ts';
import type { RunView } from '../../../shared/runs.ts';
import { session } from '../testSession.ts';

export const PREVIEW_NOW = Date.now();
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
      session({ id: 'w-mock', name: 'Full-app mockup', state: 'idle', stateSince: T(90), lastPromptAt: T(118), outcome: { kind: 'verified', declared: true, where: { at: 'main' } } }),
      session({ id: 'w-audit', name: 'Style audit', state: 'idle', stateSince: T(80), lastPromptAt: T(118), outcome: { kind: 'answer', declared: true } }),
      // Its outcome stays Released. Its own updater finishes after the reply.
      session({ id: 'w-release', name: 'Release', chatKind: 'infra', state: 'idle', stateSince: later ? T(0) : T(20), lastPromptAt: T(30),
        outcome: { kind: 'verified', declared: true, where: { at: 'released', version: 'v0.1.10' } } }),
      session({ id: 'w-cal', name: 'Calendar checks', chatKind: 'infra', stateSince: T(10), lastPromptAt: T(40), outcome: { kind: 'verified', declared: true } }),
      session({ id: 'w-publish', name: 'Publish', chatKind: 'infra', stateSince: T(5), lastPromptAt: T(9),
        outcome: { kind: 'verified', declared: true, where: { at: 'released', version: 'v1.2.3' } } }),
    ],
    workerAssignments: [
      { id: 'install', origin: 'orch-3', worker: 'w-release', at: T(30), outcome: 'finished',
        evidence: { completedAt: T(20), outcome: { kind: 'verified', declared: true, where: { at: 'released', version: 'v0.1.10' } },
          activation: { id: 'update', at: later ? T(0) : T(20), phase: later ? 'confirmed' : 'waiting',
            target: { version: '0.1.10', build: 11, revision: 'b'.repeat(40), sha256: 'a'.repeat(64) } } } },
      { id: 'cal-check', origin: 'orch-4', worker: 'w-cal', title: 'Recheck the local revision for release.', at: T(40), outcome: 'finished',
        evidence: { completedAt: T(10), outcome: { kind: 'verified', declared: true } } },
      { id: 'run-cal', origin: 'orch-4', worker: 'w-publish', title: 'Publish the new version', at: T(9), outcome: 'finished',
        evidence: { completedAt: T(5), outcome: { kind: 'verified', declared: true, where: { at: 'released', version: 'v1.2.3' } } } },
    ],
    runs: [run('run-merge', 'waiting', 'Waiting for Plan tool and Checklist UI'), run('run-publish', 'blocked', 'Blocked: Release notes was interrupted')],
    appVersion: later ? '0.1.10' : '0.1.9',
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
    { owner: 'orch-3', title: 'Bolder art style across the app', createdAt: T(120), updatedAt: T(60), steps: [
      { id: '1', title: 'Full-app mockup and shared primitives on main', chat: 'w-mock', linkedAt: T(118) },
      { id: '2', title: 'Audit of what the first style pass changed', chat: 'w-audit', linkedAt: T(118) },
      { id: '3', title: 'Owner reviews in the installed app', set: 'skipped' },
      { id: '4', title: 'Roll out to cards, zones, rail, chat, settings', set: 'skipped' },
      { id: '5', title: 'Release new version and install', chat: 'w-release', assignmentId: 'install', linkedAt: T(30) },
    ] },
    { owner: 'orch-4', title: 'Calendar sync', createdAt: T(45), updatedAt: T(40), steps: [
      { id: '1', title: 'Verify the combined changes', chat: 'w-cal', linkedAt: T(41), assignmentId: 'cal-check' },
      { id: '2', title: 'Publish the new version', chat: 'w-publish', linkedAt: T(40), queue: { id: 'run-cal', after: ['w-cal'], mode: 'all' } },
    ] },
  ];
}
