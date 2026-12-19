// The project a session's folder belongs to. A session's shell can step into any folder (a
// `cd` in Claude Code's Bash persists, and its session files then report that folder), but the
// session still belongs to the project it works in: a subfolder, the project's own
// `.agent-canvas/` data (knowledge, workflows) or a worktree never becomes a project of its own.
// Pure: imported by the server and by the page.

const WORKTREES = '/.claude/worktrees/';
const AGENT_CANVAS = /\/\.agent-canvas(?=\/|$)/;

const trimmed = (p: string): string => p.replace(/(?<=.)\/+$/, '');

/** The path cut before its first `.agent-canvas` segment: the folder where Agent canvas keeps a
    project's knowledge and workflows is part of that project, never a project itself. */
export function outsideAgentCanvas(p: string): string {
  const i = p.search(AGENT_CANVAS);
  return i <= 0 ? p : p.slice(0, i);
}

const SCRATCH = '/scratch-workspaces/';
export const lastSegment = (p: string): string => p.split('/').filter((s) => s !== '').at(-1) ?? '';

/** The zone and Run preview belong to the checkout even after a nested worktree is gone.
 * This is a grouping key only. Chat access still requires a verified project folder. */
export function zoneRoot(path: string): string {
  const cwd = outsideAgentCanvas(path);
  const wt = cwd.indexOf(WORKTREES);
  return wt === -1 ? cwd : cwd.slice(0, wt);
}

export function folderOf(path: string): string {
  // A project's `.agent-canvas` folder (knowledge, workflows) is part of the project, never a zone.
  const cwd = outsideAgentCanvas(path);
  const wt = cwd.indexOf(WORKTREES);
  if (wt !== -1) return lastSegment(cwd.slice(0, wt));
  if (cwd.includes(SCRATCH)) return '';
  return lastSegment(cwd);
}

/** Whether a path is in (or is) a `.agent-canvas` folder. */
export const inAgentCanvas = (p: string): boolean => AGENT_CANVAS.test(p);

/** `<repo>/.claude/worktrees/<name>` for a path in it, else null. */
function worktreeRoot(p: string): string | null {
  const i = p.indexOf(WORKTREES);
  if (i === -1) return null;
  const name = p.slice(i + WORKTREES.length).split('/')[0];
  return name ? p.slice(0, i + WORKTREES.length) + name : null;
}

/**
 * The project folder for a session's working folder: the folder itself, cut before any
 * `.agent-canvas` segment; the root of the worktree it is in; else the longest known project
 * `root` it is inside (its own start folder, the folders of the project's zone or orchestrator).
 * A root of `/` counts for nothing.
 */
export function projectRoot(cwd: string, roots: readonly string[] = []): string {
  if (cwd === '') return cwd;
  const p = outsideAgentCanvas(trimmed(cwd));
  const worktree = worktreeRoot(p);
  if (worktree !== null) return worktree;
  let best: string | null = null;
  for (const raw of roots) {
    const r = outsideAgentCanvas(trimmed(raw));
    if (!r.startsWith('/') || r === '/') continue;
    if ((p === r || p.startsWith(r + '/')) && (best === null || r.length > best.length)) best = r;
  }
  return best ?? p;
}

/**
 * The folder a session belongs to, from the folder it started in and the one its shell is in now
 * (Claude Code records the folder of the last `cd`, in its transcript and its session files): the
 * worktree it moved into, else the folder it started in, never a subfolder it stepped into or the
 * project's `.agent-canvas` folder. With no start folder known, the current one, cut before any
 * `.agent-canvas` segment.
 */
export function sessionFolder(startedIn: string, now: string): string {
  const start = projectRoot(startedIn);
  if (start === '') return projectRoot(now);
  if (now === '') return start;
  const current = projectRoot(now, [start]);
  return worktreeRoot(current) === current && current !== start ? current : start;
}
