// The built-in routines offered in Settings → Routines. Process reports start enabled in the real app;
// turning one on makes a schedule from its template, which can then be paused, edited (its time),
// run now or deleted like any other. What each does:
// - resume-limit: when a usage limit that cut chats off resets, each continues in its own chat
//   (the Continue prompt, through the run queue, so each project's max running holds the rest).
// - nightly-release: at 02:00, if main in the app's checkout has commits since the last release,
//   no session is mid-work and the install checks pass, the project orchestrator is asked to
//   release and install by AGENTS.md's rules (npm run update-app, never with an --allow flag).
// - morning-summary: at 08:00, a new conversation with the canvas agent summing up what landed and
//   what needs the owner. It only reads.
import type { RoutineId, ScheduleTarget, ScheduleWhen } from '../../shared/schedule/types.ts';

export interface RoutineTemplate {
  id: RoutineId;
  title: string;
  description: string;
  when: ScheduleWhen;
  target: ScheduleTarget;
  /** What it sends; the nightly release writes its brief when it runs. */
  prompt: string;
}

export const MORNING_PROMPT = `Morning summary (a routine the owner switched on in Settings → Routines). Tell me, short and plain:
1. What landed since yesterday morning: sessions that finished, and anything merged or released (read their last answers).
2. What needs me now: sessions waiting on me or interrupted, open threads, and any schedule that failed or paused itself.
3. What is scheduled to run today.
Call canvas_overview, list_open_threads and list_schedules first. Only read: do not start, stop or change any work.`;

export const ROUTINES: Record<RoutineId, RoutineTemplate> = {
  'resume-limit': {
    id: 'resume-limit',
    title: 'Resume cut-off chats when the limit resets',
    description: 'When a usage limit that cut chats off resets, each one continues in its own chat, as many at once as each project’s max running allows.',
    when: { kind: 'limitReset', repeat: true },
    target: { kind: 'routine' },
    prompt: '',
  },
  'nightly-release': {
    id: 'nightly-release',
    title: 'Nightly: release and install if main has unreleased commits',
    description: 'At 02:00, when main has commits since the last release, nothing is mid-work and the install checks pass, the project orchestrator releases the next patch and runs npm run update-app. It never overrides a refusal.',
    when: { kind: 'cron', cron: '0 2 * * *' },
    target: { kind: 'routine' },
    prompt: '',
  },
  'process-report': {
    id: 'process-report',
    title: 'Daily process report',
    description: 'Gather routing, elapsed time and usage in the Process reports board zone. Edited notes stay, and other reports expire after 14 days.',
    when: { kind: 'cron', cron: '0 9 * * *' },
    target: { kind: 'routine' },
    prompt: '',
  },
  'morning-summary': {
    id: 'morning-summary',
    title: 'Morning: summary of what landed and what needs me',
    description: 'At 08:00, the canvas agent sums up what finished and was released since yesterday, what waits on you, and what runs today. It only reads.',
    when: { kind: 'cron', cron: '0 8 * * *' },
    target: { kind: 'agent' },
    prompt: MORNING_PROMPT,
  },
};

/** The brief the nightly release hands the project orchestrator. */
export function releaseBrief(facts: { root: string; tag: string | null; unreleased: number }): string {
  const since = facts.tag ? `since ${facts.tag}` : 'and no release tag yet';
  return `Nightly release (a routine the owner switched on in Settings → Routines). Main in ${facts.root} has ${facts.unreleased} unreleased commit${facts.unreleased === 1 ? '' : 's'} touching the app ${since}. Release and install them, following AGENTS.md in that checkout exactly:
1. Work only in the main checkout at ${facts.root}, on main. Never run git stash, checkout, reset, restore or clean there, and never commit files you did not make. If any session is mid-work in that checkout, stop and report it.
2. First run the install checks: node --import tsx scripts/install-source.ts --source-only. If they refuse (pending ledger entries, unmerged branches, uncommitted changes), stop and report what they named: release nothing.
3. Follow docs/releases.md. Advance the patch from main's current version and increase the build number. Keep published tags.
4. Update package.json, package-lock.json and CHANGELOG.md. Run typecheck and tests. Commit only these three files as "Release vX.Y.Z".
5. Scan the outgoing commits and tree for private data, check main has not moved, then run npm run release to publish the tag and GitHub Release.
6. Run npm run update-app with no flags. Never pass --allow-pending, --allow-unmerged or --allow-dirty. If it refuses (pending ledger work, unmerged branches, uncommitted changes), stop and report what it named; do not work around it.
7. Report the version and commit, or why you stopped.`;
}
