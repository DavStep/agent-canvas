import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SessionView } from '../../../shared/types.ts';
import type { AppUpdateState, UpdateNotes } from '../../../shared/appUpdate.ts';
import { appSessions, UpdateButton, updateTitle } from './UpdatePopover.tsx';

import { fileEditors } from '../../../shared/updateReview.ts';

const NOW = 1_800_000_000_000;
const session = (over: Partial<SessionView>): SessionView => ({
  id: 's', provider: 'claude', hostId: null, name: 'A session', cwd: '/work/app', folder: 'app', state: 'working', need: null,
  activity: null, rawStatus: 'busy', stateSince: NOW - 3 * 60_000, startedAt: NOW - 3_600_000, branch: null, model: null,
  lastPrompt: null, lastAnswer: null, subagents: [], owner: 'here', ownerNote: null, host: null, ...over,
});
const notes: UpdateNotes = { installed: '0.2.11', next: '0.2.13', releases: [
  { version: '0.2.13', changes: [{ sha: 'a', text: 'Frosted holographic notes', kind: 'feature' }] },
  { version: '0.2.12', changes: [{ sha: 'b', text: 'Fix the log jumping', kind: 'fix' }] },
] };
const ROOTS = ['/work/app', '/work/app-topbar'];
const html = (update?: AppUpdateState, sessions: SessionView[] = []) =>
  renderToStaticMarkup(createElement(UpdateButton, { update, onUpdate: () => {}, sessions, now: NOW }));

describe('UpdateButton', () => {
  it('shows only while there is something to update', () => {
    expect(html()).toBe('');
    expect(html({ status: 'current', failed: false })).toBe('');
    expect(html({ status: 'available', failed: false })).toMatch(/data-tone="ready"[^>]*aria-label="Update available"[^>]*>.*data-pattern="download"/);
  });

  it('opens a changelog by release under the next version, with Update now', () => {
    const out = html({ status: 'available', failed: false, notes, roots: ROOTS });
    expect(out).toContain('Update to 0.2.13');
    expect(out).toContain('from 0.2.11');
    expect(out).toMatch(/<h3>0.2.13<\/h3>.*Frosted holographic notes.*<h3>0.2.12<\/h3>.*data-kind="fix".*Fix the log jumping/);
    expect(out).toMatch(/data-testid="update-now"[^>]*>Update now</);
    expect(out).not.toContain('update-hold');
  });

  it('lists one release without a heading, and says so when the changes are unknown', () => {
    const one = html({ status: 'available', failed: false, notes: { ...notes, next: null, releases: [notes.releases[0]!] } });
    expect(one).toContain('Update to the latest main');
    expect(one).not.toContain('<h3>');
    expect(html({ status: 'available', failed: false })).toContain('New work is on main that this app does not have yet.');
  });

  it('shows the exact file and its editor, including a mix of owned and orphaned inputs', () => {
    const editor = session({ name: 'Reconnect dialog', recentSteps: [{ kind: 'edit', path: 'web/src/Dialog.tsx', label: 'Edit Dialog.tsx', status: 'done' }] });
    const held = ['web/src/Dialog.tsx', 'shared/other.ts'];
    const out = html({ status: 'available', failed: false, notes, roots: ROOTS, held }, [editor]);
    expect(out).toContain('web/src/Dialog.tsx');
    expect(out).toContain('Edit reported by Reconnect dialog');
    expect(out).toContain('shared/other.ts');
    expect(out).toContain('No active editor identified');
    expect(out).toContain('Assign review');
    expect(html({ status: 'available', failed: false, notes, roots: ROOTS, held: held.slice(0, 1) }, [editor])).not.toContain('Assign review');
  });

  it('keeps an orphan actionable after queuing, even while an unrelated session works', () => {
    const out = html({ status: 'available', failed: false, notes, roots: ROOTS, held: ['shared/a.ts'], queued: true }, [session({})]);
    expect(out).toContain('data-tone="queued"');
    for (const text of ['shared/a.ts', 'No active editor identified', 'Assign review', 'Cancel queue', 'Check again']) expect(out).toContain(text);
    expect(out).not.toContain('Install anyway');
  });

  it('cannot be pressed while it builds; once built it names the busy sessions, with Install now and Cancel', () => {
    const building = html({ status: 'updating', failed: false, phase: 'building' });
    expect(building).toContain('Building update…');
    expect(building).toContain('disabled');
    expect(html({ status: 'updating', failed: false, phase: 'installing' })).toContain('Installing…');
    const waiting = html({ status: 'updating', failed: false, phase: 'waiting', busy: [{ title: 'Fix login', reason: 'turn' }, { title: 'Ship it', reason: 'approval' }] },
      [session({ id: 'f', name: 'Fix login' })]);
    expect(waiting).toContain('aria-label="Update ready · waiting for 2"');
    expect(waiting).toMatch(/Fix login.*working · 3m.*Ship it.*waiting for approval/);
    expect(waiting).toMatch(/data-testid="update-cancel"[^>]*>Cancel</);
    expect(waiting).toMatch(/data-testid="update-install-now"[^>]*>Install now</);
  });

  it('after a failed run says why and offers to try again', () => {
    const out = html({ status: 'available', failed: true, note: 'Sessions were still busy after 30 min, so the update was put off.' });
    expect(out).toContain('data-tone="failed"');
    expect(out).toContain('Retry update');
    expect(out).toContain('Sessions were still busy after 30 min');
    expect(out).toMatch(/>Try again</);
  });
});

describe('helpers', () => {
  it('appSessions keeps working sessions inside the roots, oldest first', () => {
    const a = session({ id: 'a', stateSince: 2 }), b = session({ id: 'b', stateSince: 1, cwd: '/work/app-topbar' });
    expect(appSessions([a, b, session({ id: 'c', cwd: '/work/apple' })], ROOTS).map(s => s.id)).toEqual(['b', 'a']);
    expect(appSessions([a], [])).toEqual([]);
  });

  it('never attributes an edit to an idle chat, another checkout, a failed edit, or a basename mention', () => {
    const path = 'web/src/App.tsx';
    const edit = { kind: 'edit', path, label: 'Edit App.tsx', status: 'done' } as const;
    const s = session({ recentSteps: [edit] });
    expect(fileEditors([path], [s], ROOTS[0]!).get(path)).toEqual([s]);
    expect(fileEditors([path], [{ ...s, state: 'idle' }, { ...s, cwd: ROOTS[1]! }, { ...s, recentSteps: [{ ...edit, status: 'failed' }] },
      { ...s, recentSteps: [], activity: 'Read App.tsx' }], ROOTS[0]!).size).toBe(0);
  });

  it('updateTitle', () => {
    expect(updateTitle(undefined)).toEqual({ title: 'Update ready', from: null });
    expect(updateTitle(notes)).toEqual({ title: 'Update to 0.2.13', from: 'from 0.2.11' });
  });
});
