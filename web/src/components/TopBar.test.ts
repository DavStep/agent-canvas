import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { focusLeaves, UpdateButton } from './TopBar.tsx';
import type { AppUpdateState } from '../../../shared/appUpdate.ts';

/** A stand-in for the menu's wrapper element: it contains the nodes listed. */
const menu = (...inside: object[]) => ({ contains: (n: unknown) => inside.includes(n as object) });

describe('focusLeaves', () => {
  const item = {};
  const outside = {};

  it('is true when focus moves to an element outside the menu', () => {
    expect(focusLeaves(menu(item), outside as EventTarget)).toBe(true);
  });

  it('is false when focus moves within the menu', () => {
    expect(focusLeaves(menu(item), item as EventTarget)).toBe(false);
  });

  it('is false when focus goes nowhere (an item replaced under it, or the window losing focus)', () => {
    expect(focusLeaves(menu(item), null)).toBe(false);
    expect(focusLeaves(null, outside as EventTarget)).toBe(false);
  });
});

describe('UpdateButton', () => {
  const html = (update?: AppUpdateState) => renderToStaticMarkup(createElement(UpdateButton, { update, onUpdate: () => {} }));

  it('shows only while there is something to update', () => {
    expect(html()).toBe('');
    expect(html({ status: 'current', failed: false })).toBe('');
    expect(html({ status: 'available', failed: false })).toMatch(/>Update ready</);
    expect(html({ status: 'available', failed: false })).not.toContain('available');
  });

  it('cannot be pressed again while it builds, and offers a retry after a failed run', () => {
    const building = html({ status: 'updating', failed: false, phase: 'building' });
    expect(building).toContain('Building update…');
    expect(building).toContain('disabled');
    expect(html({ status: 'updating', failed: false, phase: 'installing' })).toContain('Installing…');
    expect(html({ status: 'available', failed: true })).toContain('Retry update');
    expect(html({ status: 'available', failed: true, note: 'Sessions were still busy after 30 min, so the update was put off.' })).toContain('title="Sessions were still busy after 30 min');
  });

  it('never waits silently: once built it names the busy sessions, with Install now and Cancel', () => {
    const waiting = html({ status: 'updating', failed: false, phase: 'waiting', busy: [{ title: 'Fix login', reason: 'turn' }, { title: 'Ship it', reason: 'approval' }] });
    expect(waiting).toContain('Update ready<span class="update-more"> · waiting for 2 busy sessions</span>');
    expect(waiting).not.toContain('disabled');
    expect(waiting).toMatch(/<strong>Fix login<\/strong><span>working<\/span>.*<strong>Ship it<\/strong><span>waiting for approval<\/span>/);
    expect(waiting).toMatch(/data-testid="update-cancel"[^>]*>Cancel</);
    expect(waiting).toMatch(/data-testid="update-install-now"[^>]*>Install now</);
    expect(html({ status: 'updating', failed: false, phase: 'waiting', busy: [] })).toContain(' · installing');
  });

  it('holds while build inputs have uncommitted changes, naming them', () => {
    const held = html({ status: 'available', failed: false, held: ['web/src/App.tsx', 'server/store.ts'] });
    expect(held).toContain('Update<span class="update-more"> on hold</span>');
    expect(held).toContain('2 files the app is built from have uncommitted changes');
    expect(held).toContain('<code>web/src/App.tsx</code>');
    expect(held).toMatch(/popovertarget="update-panel"/i);
  });
});
