---
name: "Ship a UI change"
description: "Agent canvas: implement on dev with the agent-canvas-ui skill, test, review, release a patch, install from dev, verify in the installed app, write back what was learnt."
---

Steps follow AGENTS.md. The owner looks at the review before publication.

## Implement
id: implement
provider: claude
effort: high
safety: auto
after: none
done: "The change is committed locally on dev. Record the starting and ending commit IDs."

Implement this change to Agent canvas's interface: {{task}}

- Read AGENTS.md first. Then read and apply the agent-canvas-ui skill (~/.codex/skills/agent-canvas-ui/SKILL.md) before you design anything: start from the decision the owner makes on this surface.
- Motion follows docs/motion.md, lives in web/src/motion.css with the tokens in web/src/theme.css, and respects Reduce Motion.
- Never use a left- or right-edge accent bar or stripe for selection, status or emphasis: a filled rounded row, a focus ring, a dot, an icon or a word instead (web/src/noSideStripes.test.ts enforces it).
- Work directly on dev in the main checkout. Record the starting commit. Never run git stash, checkout, reset, restore or clean there. Commit only your changes. Leave publication and installation to later steps.

Report the commit range, what changed and what is left.

## Tests and typecheck
id: test
provider: claude
effort: medium
safety: auto
after: implement
done: "Typecheck, unit tests and relevant e2e tests pass on dev or pre-existing failures are documented."

Test the change for this task: {{task}}

{{previous}}

Run npm install when dependencies changed. Run npm run typecheck, npm test and the closest e2e specs (npm run test:e2e -- --grep '<area>'). Fix regressions on dev and commit only your changes. Include the original starting commit and updated tip in the handoff.

## Review
id: review
provider: claude
effort: high
safety: auto
after: test
review: true
done: "Every problem found is fixed on dev and committed, or listed for the owner."

Review the change for this task: {{task}}

{{previous}}

Read the diff from the recorded starting commit through the tested dev tip. Check it against AGENTS.md and the agent-canvas-ui skill: the decision the surface serves gets the strongest emphasis; colours come from web/src/theme.css; no side stripes; motion is in web/src/motion.css with Reduce Motion; keyboard focus shows; the board stays smooth; no secrets or machine-local paths in the repository. Fix small problems on dev and commit; list anything bigger for the owner. Report the reviewed range. Do not publish.

## Release
id: release
provider: claude
effort: medium
safety: auto
after: review
done: "The reviewed dev change is released as its own patch with a Release commit and tag, both pushed."

Release the change for this task: {{task}}

{{previous}}

1. Verify a clean main checkout on dev at the reviewed tip. Inspect npm run work and the full outgoing range. Stop if any work is unreviewed or pending. Never force-push.
2. Rerun npm run typecheck and npm test. Follow docs/releases.md. Advance the patch version and build number beyond the installed and published versions, update the lockfile and CHANGELOG.md, commit those three files as "Release vX.Y.Z", run the privacy checks and publish with npm run release.

## Install from dev
id: install
provider: claude
effort: low
safety: auto
after: release
done: "npm run update-app finished from dev in the main checkout and the installed app shows the new version."

Install the release for this task: {{task}}

{{previous}}

Build and install only from dev, in the main checkout, never from a side worktree. Run npm install when the release added dependencies, then npm run update-app (it quits, installs and reopens the app). When it refuses because work is pending or off dev, do not override it: answer with what it named and report the step as failed.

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
