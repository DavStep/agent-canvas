// Match edits to the actual main-checkout path. Session activity and display labels
// often contain only a basename, which can also refer to another file or worktree.
import { holdsTurn } from './attention.ts';
import type { SessionView } from './types.ts';
import type { AppUpdateState } from './appUpdate.ts';

export const reviewKey = (installed: string) => 'app-update-review:' + installed;

export function fileEditors(files: readonly string[], sessions: readonly SessionView[], root: string) {
  const editors = new Map<string, SessionView[]>();
  for (const s of sessions) {
    if (s.state !== 'working' && !holdsTurn(s)) continue;
    for (const step of s.recentSteps ?? []) {
      if (step.kind !== 'edit' || step.status === 'failed' || !step.path) continue;
      const absolute = step.path.startsWith('/') ? step.path : s.cwd + '/' + step.path.replace(/^\.\//, '');
      if (!absolute.startsWith(root + '/')) continue;
      const file = absolute.slice(root.length + 1);
      if (!files.includes(file)) continue;
      const matches = editors.get(file) ?? [];
      if (!matches.includes(s)) matches.push(s);
      editors.set(file, matches);
    }
  }
  return editors;
}

export function reviewFiles(state: AppUpdateState, sessions: readonly SessionView[]) {
  const root = state.roots?.[0];
  if (state.checkError || state.status !== 'available' || !root || !state.held?.length) return [];
  const editors = fileEditors(state.held, sessions, root);
  return state.held.filter(file => !editors.has(file));
}
