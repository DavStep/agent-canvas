// A session's artifacts as blocks of the AG-UI widget catalogue (shared/agui/widgets.ts), drawn by
// the catalogue's own renderer: the task list as a timeline, a walkthrough's facts as stats, its
// checks as a status list, the changed files as a files block. Only declarative data: nothing here
// (and nothing a session writes into walkthrough.json) is ever run by the page.
import type { Block } from '../../../shared/agui/widgets.ts';
import type { ChangedFile, CheckItem, SessionArtifacts, TaskList, Walkthrough } from '../../../shared/artifacts.ts';

const clip = (s: string, max: number): string => {
  const t = s.trim().replace(/\s+/g, ' ');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t || '–';
};

const plural = (n: number, word: string): string => (n === 1 ? word : `${word}s`);

const STEPS_PER_BLOCK = 20;

/** The task list as timelines of at most twenty steps (the catalogue's limit), progress on the first. */
export function taskBlocks(tasks: TaskList): Block[] {
  const done = tasks.items.filter((t) => t.status === 'done').length;
  const out: Block[] = [];
  for (let i = 0; i < tasks.items.length; i += STEPS_PER_BLOCK) {
    out.push({
      type: 'timeline',
      steps: tasks.items.slice(i, i + STEPS_PER_BLOCK).map((t) => ({ label: clip(t.label, 120), status: t.status })),
      ...(i === 0 ? { progress: { done, total: Math.max(1, tasks.items.length) } } : {}),
    });
  }
  return out;
}

const CHECK_TONE = { pass: 'ok', fail: 'error', skip: 'idle' } as const;
const CHECK_WORD = { pass: 'Passed', fail: 'Failed', skip: 'Skipped' } as const;

/** Test results and other checks: a dot and a word each, failures first. */
export function checksBlock(checks: readonly CheckItem[]): Block | null {
  if (checks.length === 0) return null;
  const order = { fail: 0, pass: 1, skip: 2 } as const;
  const items = [...checks].sort((a, b) => order[a.status] - order[b.status]).slice(0, 40).map((c) => ({
    label: clip(c.label, 120),
    detail: clip(c.detail ? `${CHECK_WORD[c.status]} · ${c.detail}` : CHECK_WORD[c.status], 240),
    tone: CHECK_TONE[c.status],
  }));
  return { type: 'status', title: 'Checks', items };
}

/** A walkthrough's headline facts: the version installed, how the checks went, what changed, what there is to see. */
export function walkthroughStats(w: Walkthrough, a: Pick<SessionArtifacts, 'files' | 'media'>): Block | null {
  const items: Extract<Block, { type: 'stats' }>['items'] = [];
  if (w.version) items.push({ label: 'Version installed', value: clip(w.version, 40) });
  if (w.checks.length > 0) {
    const failed = w.checks.filter((c) => c.status === 'fail').length;
    const passed = w.checks.filter((c) => c.status === 'pass').length;
    const skipped = w.checks.length - failed - passed;
    items.push({
      label: 'Checks',
      value: failed > 0 ? `${failed} failed` : `${passed} passed`,
      detail: [failed > 0 && passed > 0 ? `${passed} passed` : '', skipped > 0 ? `${skipped} skipped` : ''].filter(Boolean).join(', ') || undefined,
      tone: failed > 0 ? 'error' : 'ok',
    });
  }
  if (a.files.length > 0) {
    const added = a.files.reduce((n, f) => n + f.added, 0);
    const removed = a.files.reduce((n, f) => n + f.removed, 0);
    items.push({ label: 'Files changed', value: String(a.files.length), detail: `+${added} −${removed}` });
  }
  const shown = w.media.length;
  if (shown > 0) {
    const videos = a.media.filter((m) => w.media.includes(m.id) && m.kind === 'video').length;
    items.push({ label: 'Evidence', value: String(shown), detail: videos === 0 ? plural(shown, 'screenshot') : videos === shown ? plural(shown, 'recording') : `${shown - videos} ${plural(shown - videos, 'screenshot')}, ${videos} ${plural(videos, 'recording')}` });
  }
  return items.length > 0 ? { type: 'stats', items: items.slice(0, 6) } : null;
}

/** The changed files with their line counts (the catalogue's files block lists at most forty). */
export function filesBlock(files: readonly ChangedFile[]): Block | null {
  if (files.length === 0) return null;
  return { type: 'files', files: files.slice(0, 40).map((f) => ({ path: clip(f.path, 400), added: f.added, removed: f.removed })) };
}
