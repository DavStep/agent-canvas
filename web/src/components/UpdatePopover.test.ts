import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SessionView } from '../../../shared/types.ts';
import type { AppUpdateState, UpdateNotes } from '../../../shared/appUpdate.ts';
import { appSessions, attribute, UpdateButton, updateTitle } from './UpdatePopover.tsx';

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

  it('on hold names the sessions still working on the app, with the files behind a disclosure', () => {
    const sessions = [
      session({ id: 'x', name: 'Reconnect dialog', activity: 'Editing ReconnectDialog.tsx' }),
      session({ id: 'y', name: 'Schema graph', provider: 'codex', cwd: '/work/app-topbar/server' }),
      session({ id: 'z', name: 'Elsewhere', cwd: '/work/other' }),
      session({ id: 'w', name: 'Idle one', state: 'idle' }),
    ];
    const out = html({ status: 'available', failed: false, notes, roots: ROOTS, held: ['web/src/ReconnectDialog.tsx', 'shared/a.ts'] }, sessions);
    expect(out).toContain('data-tone="held"');
    expect(out).toContain('Waiting for 2 sessions still working on the app');
    expect(out).toMatch(/Reconnect dialog.*editing ReconnectDialog.tsx.*working · 3m/);
    expect(out).toContain('Schema graph');
    expect(out).not.toContain('Elsewhere');
    expect(out).not.toContain('Idle one');
    expect(out).toMatch(/<details class="up-files"><summary>2 uncommitted files<\/summary>/);
    expect(out).toMatch(/data-testid="update-queue"[^>]*>Update when they finish</);
    expect(out).toMatch(/data-testid="update-anyway"[^>]*>Install anyway</);
    // The changelog comes first, the note under it.
    expect(out.indexOf('update-changelog')).toBeLessThan(out.indexOf('update-hold'));
  });

  it('on hold with nobody working says so plainly', () => {
    const out = html({ status: 'available', failed: false, roots: ROOTS, held: ['shared/a.ts'] });
    expect(out).toContain('A file the app is built from has uncommitted changes, and no session is working on them.');
    expect(out).toMatch(/>Update once committed</);
  });

  it('queued: the pill says so, and the popover offers Cancel', () => {
    const out = html({ status: 'available', failed: false, roots: ROOTS, held: ['shared/a.ts'], queued: true }, [session({})]);
    expect(out).toContain('data-tone="queued"');
    expect(out).toContain('Starts by itself once they finish.');
    expect(out).toMatch(/data-testid="update-unqueue"[^>]*>Cancel</);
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

  it('attribute matches files a session names in its edits or activity', () => {
    const s = session({ id: 'x', recentSteps: [{ kind: 'edit', label: 'web/src/App.tsx', status: 'done' }] });
    expect([...attribute(['web/src/App.tsx', 'shared/b.ts'], [s])]).toEqual([['x', ['App.tsx']]]);
  });

  it('updateTitle', () => {
    expect(updateTitle(undefined)).toEqual({ title: 'Update ready', from: null });
    expect(updateTitle(notes)).toEqual({ title: 'Update to 0.2.13', from: 'from 0.2.11' });
  });
});
