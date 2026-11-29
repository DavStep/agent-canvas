// The lessons this project's knowledge base starts with. They are committed as files in
// `.agent-canvas/knowledge/` (seeds.test.ts keeps the files and this list the same), and the demo
// writes them into its throwaway store so Settings → Knowledge has something to show.
import type { KnowledgeEntry } from '../../shared/knowledge.ts';

const SEEDED = '2026-11-29';
const seed = (e: Pick<KnowledgeEntry, 'id' | 'title' | 'tags' | 'body' | 'pinned'>): KnowledgeEntry =>
  ({ ...e, author: 'owner', source: 'seed', created: SEEDED, updated: SEEDED });

export const SEEDS: KnowledgeEntry[] = [
  seed({
    id: 'install-only-from-main',
    title: 'Install the app only from main, with the update script',
    tags: ['install', 'release', 'git', 'worktree'],
    pinned: true,
    body: `Build and install Agent canvas only from \`main\` in the main checkout, with \`npm run update-app\` (or \`npm run install-app\`). Never install from a side branch or worktree: merge the work into main first, so the next update cannot drop it.

The scripts refuse while the work ledger (\`npm run work\`) has pending work or a branch has commits main lacks, and name what would be left out. \`--allow-unmerged\` and \`--allow-pending\` are only for leaving that work out on purpose; say so when you use them. After merging new dependencies, run \`npm install\` in the main checkout before updating.`,
  }),
  seed({
    id: 'no-side-accent-bars',
    title: 'No left-edge or right-edge accent bars, ever',
    tags: ['ui', 'design', 'css', 'selection'],
    pinned: true,
    body: `The owner dislikes side stripes. Never mark selection, status or emphasis with a coloured \`border-left\` / \`border-inline-start\`, an inset box-shadow with a sideways offset, a thin \`::before\`/\`::after\` bar or an absolutely positioned stripe.

Instead: a selected row gets a filled rounded background (\`var(--sel-fill)\`), a hovered row a fainter one (\`var(--row-hover)\`), keyboard focus a \`:focus-visible\` outline in \`var(--ring)\`, and state a dot, an icon or a word. \`web/src/noSideStripes.test.ts\` enforces it in \`npm test\`.`,
  }),
  seed({
    id: 'do-not-stall-on-sign-off',
    title: "Don't stall on sign-off or waiting: pick the recommended option and keep going",
    tags: ['workflow', 'decisions', 'owner-preference'],
    pinned: true,
    body: `When a choice has a sensible default, pick the recommended option, note the choice and the reason in the report, and keep shipping. Do not end a turn to ask for design sign-off or to wait for something that can be checked or linked instead (queue work with \`after\` rather than polling).

Stop and ask only when the decision is truly the owner's: it is destructive or outward-facing, or no option is clearly better. Consent prompts still apply: this never means skipping a permission.`,
  }),
  seed({
    id: 'to-look-at-needs-real-artifacts',
    title: '"To look at" needs real artifacts from the installed app, not a claim',
    tags: ['verification', 'screenshots', 'look', 'install'],
    pinned: false,
    body: `A finished task the owner should look at must come with the thing itself: screenshots or a recording taken from the installed app in /Applications, saved as files and shown or attached. Saying "it works" or "verified" is not evidence.

Label dev-build or e2e screenshots as such; never present them as the installed app. If the installed app cannot be checked yet, say exactly what is unverified.`,
  }),
  seed({
    id: 'never-pitch-shift-tts',
    title: 'Never pitch-shift text-to-speech voices',
    tags: ['voice', 'tts', 'speech', 'audio'],
    pinned: false,
    body: `Spoken replies keep the voice's own pitch (\`pitch: 1\`). Change only the speaking rate, and only slightly; do not pitch-shift or time-stretch audio to make a voice sound different. Pick a different voice instead (\`web/src/voice/voices.ts\`).`,
  }),
  seed({
    id: 'bound-caches-and-polling',
    title: 'Keep the app light when idle: bounded caches, no re-reading on a timer',
    tags: ['performance', 'memory', 'polling', 'cache'],
    pinned: false,
    body: `Long sessions made the app lag three ways: closed chats kept their state, long tool output was copied many times over while a chat opened, and an idle canvas kept the GPU busy. Release what a closed chat holds, bound every cache and buffer, read files on demand or on a filesystem event rather than on a timer, and keep idle cards and offscreen zones from rendering.

Before changing chat lifetimes, history readers, caches, polling or canvas rendering, read \`docs/memory-performance.md\` and run its checks for the path you changed.`,
  }),
  seed({
    id: 'neutral-surfaces-colour-identifies',
    title: 'Neutral surfaces; colour only where it identifies something',
    tags: ['ui', 'design', 'color'],
    pinned: false,
    body: `Surfaces and controls stay neutral. Colour is for identifying a project, a data series or a state: then its dot, line and legend use the same vibrant hue at full strength, series take the shared chart palette, and status takes the semantic state colours. Keep labels readable and use lighter tints only for supporting fills. A link, a button or a selected row is not a reason for colour.`,
  }),
];
