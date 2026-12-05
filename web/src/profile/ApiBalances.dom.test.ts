// @vitest-environment jsdom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { AccountsView, ProviderAccount } from '../../../shared/account.ts';
import { ProfilePage } from './ProfilePage.tsx';

const signedOut: ProviderAccount = { provider: 'claude', signedIn: false, email: null, plan: null, windows: [], note: null };
const signedIn = { ...signedOut, signedIn: true, subscription: true, plan: 'pro' };
const plans: AccountsView = {
  claude: { ...signedIn, windows: [{ label: 'Weekly', usedPercent: 25, resetsAt: null }] },
  codex: { ...signedIn, provider: 'codex', availableResets: 0, note: 'Codex usage credits: 27.50' },
};
const apiKey = { ...signedIn, subscription: false, plan: 'API key' };
const cases: Array<[string, AccountsView | null, string | null]> = [
  ['subscriptions', plans, null],
  ['API keys', { claude: apiKey, codex: { ...apiKey, provider: 'codex' } }, null],
  ['signed out', { claude: signedOut, codex: { ...signedOut, provider: 'codex' } }, null],
  ['account read failed', null, 'Fixture offline'],
];

it.each(cases)('shows the organization billing links for %s', (_name, accounts, error) => {
  const el = document.createElement('div');
  el.innerHTML = renderToStaticMarkup(createElement(ProfilePage, {
    data: { accounts, loading: false, error, readAt: Date.now(), refresh() {}, async signOutClaude() {} },
    onPermissions() {}, noteAppearance: 'canvas', onNoteAppearanceChange() {},
    glassZones: false, onGlassZonesChange() {}, onClose() {},
  }));

  const balances = el.querySelector('section[aria-label="API balances"]')!;
  expect(balances.querySelectorAll('.pf-setting .pf-quiet')).toHaveLength(2);
  for (const status of balances.querySelectorAll('.pf-setting .pf-quiet')) {
    expect(status.textContent).toContain('Balance unavailable');
  }
  expect(Array.from(balances.querySelectorAll('a'), link => link.href)).toEqual([
    'https://platform.claude.com/settings/billing',
    'https://platform.openai.com/settings/organization/billing/credit-grants',
  ]);
  expect(balances.textContent).not.toMatch(/[\d$%]/);
  if (accounts === plans) {
    expect(el.querySelector('[role="meter"]')?.getAttribute('aria-valuenow')).toBe('75');
    expect(el.querySelector('section[aria-label="Codex"]')?.textContent).toContain('Codex usage credits: 27.50');
  }
  if (error) expect(el.querySelector('[role="alert"]')?.textContent).toContain(error);
});

it('resolves the old usage section to the Account quota cards', () => {
  const el = document.createElement('div');
  el.innerHTML = renderToStaticMarkup(createElement(ProfilePage, {
    initialSection: 'usage', data: { accounts: plans, loading: false, error: null, readAt: Date.now(), refresh() {}, async signOutClaude() {} },
    onPermissions() {}, noteAppearance: 'canvas', onNoteAppearanceChange() {}, glassZones: false, onGlassZonesChange() {}, onClose() {},
  }));
  expect(el.querySelector('.pf-body')?.getAttribute('data-section')).toBe('account');
  expect(el.querySelector('[aria-current="page"]')?.textContent).toBe('Account');
  expect(el.querySelector('[role="meter"]')?.getAttribute('aria-valuenow')).toBe('75');
  expect(el.querySelector('details.us-history')?.hasAttribute('open')).toBe(false);
});
