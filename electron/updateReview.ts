import { reviewFiles, reviewKey } from '../shared/updateReview.ts';
import type { AppUpdateState } from '../shared/appUpdate.ts';
import type { SessionView } from '../shared/types.ts';
import type { RunTarget } from '../shared/runs.ts';
import type { RunStore } from '../server/runs/store.ts';

/** A click assigns a normal, durable worker run. Re-read the hold after login lookup:
    a file can be committed or an editor can appear while that lookup is pending. */
export async function assignUpdateReview(
  store: RunStore, refresh: () => Promise<void>, state: () => AppUpdateState,
  sessions: () => readonly SessionView[], target: (root: string) => Promise<Extract<RunTarget, { kind: 'new' }>>,
) {
  await refresh();
  const before = state();
  const root = before.roots?.[0];
  const release = before.notes;
  const requested = reviewFiles(before, sessions());
  if (!root || !release?.next || !requested.length) throw new Error('The update hold changed. Check the listed files again.');
  const key = reviewKey(release.installed);
  const exists = () => store.runs().some(r => r.requestKey === key && r.target.kind === 'new' && r.target.cwd === root);
  if (exists()) return;
  const worker = await target(root);
  await refresh();
  const current = state();
  const unowned = reviewFiles(current, sessions());
  const files = requested.filter(file => unowned.includes(file));
  if (current.roots?.[0] !== root || current.notes?.next !== release.next || !files.length) throw new Error('The update hold changed. Check the listed files again.');
  if (exists()) return;
  store.queue({
    target: worker, after: [], by: 'owner', requestKey: key,
    updateReview: { installed: release.installed, files }, prompt: reviewPrompt(release.next, files),
  });
  await store.flush();
}

export function reviewPrompt(release: string, files: string[]) {
  return 'Review the uncommitted build inputs holding the Agent canvas update to ' + release + '.\n' +
    'Inspect their diffs and history, identify who is working on them, and explain the changes in this chat. ' +
    'Ask the owner before committing, moving, reverting or otherwise modifying existing edits. After approval, resolve only those approved files and verify the result. ' +
    'Leave install and queue controls to the owner. Preserve stopped chats and all release safeguards.\n\nFiles to review (JSON):\n' + JSON.stringify(files, null, 2);
}
