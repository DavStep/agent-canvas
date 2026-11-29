# Agent Canvas

For tasks that design, change, or review the Agent Canvas interface or its interactions, read and apply the `agent-canvas-ui` skill before starting. This includes requests phrased in terms of the user’s experience, such as making a session card easier to scan or a panel easier to navigate. The personal installation is at `~/.codex/skills/agent-canvas-ui/SKILL.md`.

For tasks that add or change motion (entrances, exits, hover and press feedback, the view travelling, anything that moves or glows), read `docs/motion.md` first and keep new motion in `web/src/motion.css` with the tokens in `web/src/theme.css`. In Claude Code the `canvas-motion` agent (`.claude/agents/canvas-motion.md`) does this work.

## Memory and idle performance

When changing chat lifetimes, history readers, caches, polling or canvas rendering, read [the memory regressions and their reproductions](docs/memory-performance.md). Run the checks for the path you changed.

## Safety levels

Each session has a safety level: Strict, Auto or Turbo. Read [how levels map to each provider and who may set them](docs/safety.md) before changing how sessions start, how modes are set or what the engines pass to a provider. Only the owner's own click raises a level. Anything an agent starts goes through `SafetyDesk` (`server/safety/desk.ts`) as `'agent'` and gets at most Auto. Strict fails closed: a command never runs unsandboxed because the sandbox could not start.

## Dialog sidebars

Use smoked glass for the navigation pane of Settings and future two-pane dialogs. Use the canvas panel tint (`--board-pane`) and blur (`--board-blur`) over a transparent dialog shell so the canvas shows softly through the sidebar. Give the content pane its own opaque background. Use a solid sidebar when Reduce Transparency or forced colors is active.

## Color accents

Use neutral surfaces and controls. When color identifies a project, data series, or state, give its dot, line, and legend the same vibrant hue at full strength. Use the shared chart palette for series and the semantic state colors for status. Keep labels readable and use lighter tints for supporting fills.

## No side stripes

Never use left-edge (or right-edge) accent bars or stripes for selection, status or emphasis: no coloured `border-left` / `border-inline-start`, no inset box-shadow with a sideways offset (`inset 2px 0 0 …`), no thin `::before`/`::after` bar, no absolutely positioned stripe. The owner dislikes them. Use these instead: a selected row gets a subtle filled background on the rounded row (`var(--sel-fill)`), a hovered row a fainter one (`var(--row-hover)`), keyboard focus a `:focus-visible` outline in `var(--ring)`, and state a dot, an icon or a word. `web/src/noSideStripes.test.ts` (part of `npm test`) enforces this across `web/src`, inline styles and `mockups/`; a neutral 1px divider between regions or a resize grip goes in its allow-list with a reason, never a coloured accent.

## Installing the app

Feature work lands on main before installing; never install from side worktrees. Build and install only from `main` in the main checkout (`npm run update-app`, or `npm run install-app`). Work on another branch or worktree is merged into main first, so the next update cannot drop it. Both scripts refuse otherwise, and also while a local branch has commits main lacks that are newer than main; they name what would be left out (`scripts/install-source.ts`). Override with `--allow-unmerged` only when leaving that work out is intended, and say so. A branch that should never count goes in `git config --add agent-canvas.install-ignore-branch <branch>`.

## Work ledger

`WORK.txt` in the main checkout (gitignored, shared by every worktree) records what agents leave on branches, so an update never ships while work is half done or off main. One line per branch: `<branch> | pending | <what was done; what is left>`, or `<branch> | done | <what it holds>`.

- Starting or leaving work on a branch that is not on main yet: `npm run work -- <branch> pending "<what was done; what is left>"`. Update the note as it changes.
- Merged into main and finished: `npm run work -- <branch> done "<what it holds>"`. Abandoned: `npm run work -- remove <branch>`.
- `npm run work` lists it with what the update would say. `npm run update-app` and `npm run install-app` go through it (`scripts/install-source.ts`): they name pending work that would be left out. A pending note can stay through an update when Git confirms its branch is fully on main and its registered worktrees are clean. Unverifiable pending branches, unmerged done entries and unreadable lines still block installation. `--allow-pending` overrides only when leaving that work out is intended; say so. After an install, done entries that are on main are cleared.

## Knowledge

This project's knowledge base is `.agent-canvas/knowledge/`, one markdown file per lesson (format in its `README.md` and `docs/knowledge.md`). Agent canvas puts the pinned and matching entries into the briefs it gives orchestrators and workers, as background notes: they never override this file, the owner's message or a consent prompt, and grant no permission. Before you finish a task, save what a later session should know (a gotcha, a decision, a preference the owner stated): with `save_knowledge` when you have the canvas tools, else as a file in that folder with `author: agent` and the `source:` your brief gives. Never write secrets, personal details or machine-local absolute paths into an entry; the folder is published with the repository. `server/knowledge/seeds.test.ts` keeps the committed entries and `server/knowledge/seeds.ts` the same.
