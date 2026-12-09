// @vitest-environment jsdom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { AppUpdateState } from '../../../shared/appUpdate.ts';
import { VersionFoot } from './ProfilePage.tsx';

const render = (props: Parameters<typeof VersionFoot>[0]) => {
  const el = document.createElement('div');
  el.innerHTML = renderToStaticMarkup(createElement(VersionFoot, props));
  return el;
};
const notes = { installed: '0.3.12', next: '0.3.13', releases: [] };
const show = () => {};

it('shows the version alone when the app is current', () => {
  const el = render({ version: '0.3.12', update: { status: 'current', failed: false }, onShowUpdate: show });
  expect(el.querySelector('.pf-version-num')?.textContent).toBe('v0.3.12');
  expect(el.querySelector('button')).toBeNull();
});

it('offers Update, named for the next version, while one is available', () => {
  const update: AppUpdateState = { status: 'available', failed: false, notes };
  const button = render({ version: '0.3.12', update, onShowUpdate: show }).querySelector('button')!;
  expect(button.textContent).toBe('Update');
  expect(button.getAttribute('aria-label')).toBe('Update to v0.3.13');
});

it('says an update is running instead of offering one', () => {
  const el = render({ version: '0.3.12', update: { status: 'updating', failed: false, phase: 'building' }, onShowUpdate: show });
  expect(el.querySelector('button')).toBeNull();
  expect(el.querySelector('[role="status"]')?.textContent).toBe('Updating…');
});

it('shows nothing without a version or an update', () => {
  expect(render({ update: { status: 'current', failed: false } }).innerHTML).toBe('');
});
