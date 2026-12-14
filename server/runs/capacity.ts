// Display names can collide. A cap follows the canonical primary checkout, including its
// linked worktrees. Old releases saved just a folder label in runs.json.
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { projectRoot } from '../../shared/projectRoot.ts';
import { projectFolders } from '../agent/projectFolders.ts';
import { folderOf } from '../activity.ts';

export const capKey = (root: string): string => 'v1:' + root;
export const capPath = (key: string): string | null => key.startsWith('v1:/') ? key.slice(3) : null;

export async function primaryFolder(cwd: string): Promise<string> {
  const root = projectRoot(path.resolve(cwd));
  return (await projectFolders(root).catch(() => []))[0] ?? root;
}

export async function capacityProjects(keys: string[], paths: string[], folders = projectFolders) {
  const roots = new Set(keys.flatMap(k => capPath(k) ?? []));
  // Only ask Git about capped projects and possible matches for legacy keys.
  for (const cwd of paths) if (keys.includes(folderOf(cwd))) roots.add(cwd);
  const projects = new Map<string, string>();
  await Promise.all([...roots].map(async cwd => {
    const checkouts = await folders(cwd).catch(() => []);
    const primary = checkouts[0] ?? cwd;
    projects.set(cwd, primary);
    for (const checkout of checkouts) projects.set(checkout, primary);
  }));
  await Promise.all(paths.map(async cwd => {
    if (projects.has(cwd)) return;
    const root = projectRoot(cwd);
    const real = await realpath(root).catch(() => root);
    projects.set(cwd, projects.get(real) ?? real);
  }));
  return projects;
}

export function migrateCaps(limits: Record<string, number>, projects: ReadonlyMap<string, string>): Record<string, number> {
  const next = { ...limits };
  for (const [label, max] of Object.entries(limits)) {
    if (!label || capPath(label)) continue;
    const matching = new Set([...projects].filter(([cwd]) => folderOf(cwd) === label).map(([, root]) => root));
    // Keep ambiguous legacy caps as a fallback until their owner identifies the projects.
    if (matching.size !== 1) continue;
    const key = capKey([...matching][0]!);
    next[key] ??= max;
    delete next[label];
  }
  return next;
}
