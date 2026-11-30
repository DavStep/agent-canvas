// The workflows that ship with the app, written in the file format itself (shared/workflows.ts), so
// every shipped template is read by the same parser and validator as a project's own. "Fix a bug"
// and "Investigate and report" suit any project and show in every one (Settings → Workflows,
// "Shipped"); a project's file with the same id replaces it there. "Ship a UI change" carries this
// repository's own rules (AGENTS.md), so it lives in the repository, at
// .agent-canvas/workflows/ship-a-ui-change.md; defaults.test.ts keeps that file and the copy here the
// same, and the demo seeds it.
import { parseWorkflowText, validateWorkflow, type Workflow } from '../../shared/workflows.ts';

export const FIX_A_BUG = `---
name: "Fix a bug"
description: "Reproduce the bug, fix it with a test that proves it, then review the fix before it goes further."
---

## Reproduce
id: reproduce
provider: claude
effort: medium
safety: auto
after: none
done: "A failing test that shows the bug, or exact steps that show it when a test cannot."

Reproduce this bug: {{task}}

Read the project's AGENTS.md (or README) first and follow its rules. Find where the bug comes from and write the smallest failing test that shows it. When a test cannot show it, write down exact steps and what happens. Change no behaviour yet. Say where the test is and why it fails.

## Fix
id: fix
provider: claude
effort: high
safety: auto
after: reproduce
done: "The failing test passes, the project's tests and typecheck pass, and the fix is committed on its own branch."

Fix this bug: {{task}}

{{previous}}

Work on a new branch (in its own git worktree when the project uses them), not on the main branch. Make the smallest change that fixes the cause, not the symptom. Run the project's tests and typecheck, fix what fails, and commit. Do not merge or release. Say the branch, what changed and why.

## Review
id: review
provider: claude
effort: high
safety: auto
after: fix
review: true
done: "Every problem found is fixed on the branch or listed for the owner."

Review the fix for this bug: {{task}}

{{previous}}

Read the diff against the main branch. Check that the test fails without the fix and passes with it, that the change follows the project's rules, and that nothing else broke. Fix small problems on the branch and commit; list anything bigger for the owner. Do not merge.
`;

export const INVESTIGATE_AND_REPORT = `---
name: "Investigate and report"
description: "Look into a question from two sides at once (the code and its history), then write one short report. Changes nothing."
---

## Read the code
id: code
provider: claude
effort: medium
safety: auto
after: none
done: "The parts of the code that answer the question are named, with file paths and what each one does."

Investigate this in the code: {{task}}

Read the code that bears on it and say what you find, with file paths and line numbers. Change nothing: no edits, no commits, no installs.

## Read the history
id: history
provider: claude
effort: low
safety: auto
after: none
done: "The commits, notes and earlier decisions that bear on the question are named, or it is said that there are none."

Investigate the history of this: {{task}}

Look at the git log and blame for the files involved, the project's docs and its knowledge base (.agent-canvas/knowledge/) for earlier decisions and known problems. Change nothing. Say what you find, with commit ids.

## Write the report
id: report
provider: claude
effort: medium
safety: auto
after: code, history
done: "A short report: the answer, the evidence for it, and what to do next."

Write a short report for the owner on: {{task}}

{{previous}}

Lead with the answer in one or two sentences, then the evidence (paths, line numbers, commit ids) and what you recommend doing next. Say plainly what is still unknown. Change nothing. When you learn something a later session should know, save it to the project's knowledge base (save_knowledge when you have it).
`;

/** This repository's own: AGENTS.md's rules for a change to the interface, from branch to the installed app. */
export const SHIP_A_UI_CHANGE = `---
name: "Ship a UI change"
description: "Agent canvas: implement on a branch with the agent-canvas-ui skill, test, review, merge and release a patch, install from main, verify in the installed app, write back what was learnt."
---

Steps follow AGENTS.md. The owner looks at the review before anything is merged.

## Implement
id: implement
provider: claude
effort: high
safety: auto
after: none
done: "The change is committed on its own branch in its own worktree, the branch is in the ledger as pending, and the answer names the branch and the worktree."

Implement this change to Agent canvas's interface: {{task}}

- Read AGENTS.md first. Then read and apply the agent-canvas-ui skill (~/.codex/skills/agent-canvas-ui/SKILL.md) before you design anything: start from the decision the owner makes on this surface.
- Motion follows docs/motion.md, lives in web/src/motion.css with the tokens in web/src/theme.css, and respects Reduce Motion.
- Never use a left- or right-edge accent bar or stripe for selection, status or emphasis: a filled rounded row, a focus ring, a dot, an icon or a word instead (web/src/noSideStripes.test.ts enforces it).
- Work on a new branch in your own git worktree. Never run git stash, checkout, reset, restore or clean in the shared main checkout, and never commit another session's files.
- Record the branch: npm run work -- <branch> pending "<what was done; what is left>".
- Commit as you go. Do not merge, release or install: later steps do that.

Say the branch, the worktree path, what changed and what is left.

## Tests and typecheck
id: test
provider: claude
effort: medium
safety: auto
after: implement
done: "With current main merged in, npm run typecheck and npm test pass on the branch, and the closest e2e specs pass or fail on plain main too."

Test the change for this task: {{task}}

{{previous}}

In that branch's worktree: merge current main into the branch, keeping both sides, and run npm install when dependencies changed. Run npm run typecheck, npm test, and the e2e specs closest to the change (npm run test:e2e -- --grep '<area>'). Fix what fails on the branch and commit. An e2e failure that also fails on plain main is named as such, not fixed here.

## Review
id: review
provider: claude
effort: high
safety: auto
after: test
review: true
done: "Every problem found is fixed on the branch and committed, or listed for the owner."

Review the change for this task: {{task}}

{{previous}}

Read the diff against main (git diff main...<branch>). Check it against AGENTS.md and the agent-canvas-ui skill: the decision the surface serves gets the strongest emphasis; colours come from web/src/theme.css; no side stripes; motion is in web/src/motion.css with Reduce Motion; keyboard focus shows; the board stays smooth; no secrets or machine-local paths in the repository. Fix small problems on the branch and commit; list anything bigger for the owner. Do not merge.

## Merge and release
id: release
provider: claude
effort: medium
safety: auto
after: review
done: "The branch is on main, released as its own patch with a Release commit and tag, both pushed, and the ledger says done."

Merge and release the change for this task: {{task}}

{{previous}}

1. In the branch's worktree, merge current main in again (keeping both sides) and rerun npm run typecheck and npm test.
2. Merge the branch into main without rewriting history. Never force-push. Work in the main checkout only when its working tree is clean; never git stash, checkout, reset, restore or clean there.
3. Release the next patch: look at the latest tag at that moment and take the next free 0.2.N (never reuse a number). Set it in package.json and the lock file, commit only those two files as "Release 0.2.N", check main did not move meanwhile, tag v0.2.N, and push main and the tag.
4. Mark the ledger: npm run work -- <branch> done "<what it holds>; released in 0.2.N".

## Install from main
id: install
provider: claude
effort: low
safety: auto
after: release
done: "npm run update-app finished from main in the main checkout and the installed app shows the new version."

Install the release for this task: {{task}}

{{previous}}

Build and install only from main, in the main checkout, never from a side worktree. Run npm install when the release added dependencies, then npm run update-app (it quits, installs and reopens the app). When it refuses because work is pending or off main, do not override it: answer with what it named and report the step as failed.

## Verify in the installed app
id: verify
provider: claude
effort: medium
safety: auto
after: install
done: "Screenshots of the change in the installed app are saved as a Walkthrough with the version and the checks, and the lesson is saved to the knowledge base."

Verify the change in the installed Agent canvas for this task: {{task}}

{{previous}}

Check it in the installed app the way the owner will use it: the state most likely to show clipping, an obscured action or competing emphasis, with the pointer and the keyboard, at 1440 × 900 and at the minimum 1100 × 700. When you have the canvas_browser tools, start with app_verify: it opens a separate demo instance of the installed app and reports its version with screenshots; drive it further with the browser tools.

Save the screenshots (and a short recording when motion changed) in your session's artifacts folder, $AGENT_CANVAS_ARTIFACTS/<your session id>/ (or $AGENT_CANVAS_ARTIFACTS/inbox/<short-name>/ when you do not know the id), with a walkthrough.json that gives the title, the version you checked and each check with pass, fail or skip (AGENTS.md, Artifacts). Never put screenshots in the repository.

Then save what a later session should know (a gotcha, a decision, a preference the owner stated) to the project's knowledge base: with save_knowledge when you have it, else as a file in .agent-canvas/knowledge/ with author: agent.
`;

function load(id: string, text: string): Workflow {
  const { draft, problems } = parseWorkflowText(text);
  const all = [...problems, ...validateWorkflow(draft)];
  if (all.length > 0) throw new Error(`The shipped workflow ${id} does not read: ${all.map((p) => p.message).join('; ')}`);
  return { id, ...draft };
}

/** Shipped with the app and shown in every project. */
export const BUILTIN_WORKFLOWS: readonly Workflow[] = [
  load('fix-a-bug', FIX_A_BUG),
  load('investigate-and-report', INVESTIGATE_AND_REPORT),
];

/** This repository's own, kept in .agent-canvas/workflows/ (and seeded into the demo). */
export const PROJECT_WORKFLOWS: readonly { id: string; text: string }[] = [
  { id: 'ship-a-ui-change', text: SHIP_A_UI_CHANGE },
];
