// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AccountsView, ProviderAccount } from '../../../shared/account.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const out: ProviderAccount = { provider: 'claude', signedIn: false, email: null, plan: null, windows: [], note: null };
const claude: ProviderAccount = { ...out, signedIn: true, subscription: true, plan: 'team', email: 'owner@example.com',
  windows: [{ label: 'Weekly', usedPercent: 25, resetsAt: null }] };
const codex: ProviderAccount = { ...claude, provider: 'codex', plan: 'pro', email: 'other@example.com', availableResets: 0, note: 'Codex usage credits: 27.50' };

const runtime: import('../../../shared/runtimes.ts').RuntimeView = {
  provider: 'codex', scope: 'canvas', path: '/fixture/codex', version: '1.2.3', manager: 'Homebrew',
  availability: { state: 'available', target: '1.2.4' }, action: 'update',
};
let host: HTMLElement;
let root: Root;
let settings: Record<string, unknown>;
const bridge = {
  nativeRuntimes: vi.fn(async () => [runtime]),
  updateRuntime: vi.fn(async () => 'Installed version 1.2.4.'),
  getSettings: vi.fn(async () => settings),
  setSettings: vi.fn(async (patch: { agentKey?: { provider: 'claude' | 'codex'; key: string | null } }) => {
    if (patch.agentKey) settings = { ...settings, agentKeys: { ...settings.agentKeys as object, [patch.agentKey.provider]: patch.agentKey.key !== null } };
  }),
  connectSubscription: vi.fn(async (provider: string, name?: string) => ({ command: `${provider} login${name ? ' ' + name : ''}`, opened: true, profileId: name ? 'home:' + 'a'.repeat(64) : undefined })),
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  settings = { agentKeys: { claude: true, codex: false }, acpAgents: [], acpPresets: [] };
  for (const f of Object.values(bridge)) f.mockClear();
  Object.assign(window, { canvas: bridge });
  if (!HTMLElement.prototype.showPopover) HTMLElement.prototype.showPopover = function () {};
  if (!HTMLElement.prototype.hidePopover) HTMLElement.prototype.hidePopover = function () {};
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

async function open(accounts: AccountsView | null, signOut = vi.fn(async () => {})) {
  vi.resetModules();   // settings are read once a page: each test starts unread
  const { ProfilePage } = await import('./ProfilePage.tsx');
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const props = {
    data: { accounts, loading: false, error: null, readAt: Date.now(), refresh() {}, signOut },
    onPermissions() {}, noteAppearance: 'canvas' as const, onNoteAppearanceChange() {}, glassZones: false, onGlassZonesChange() {}, onClose() {},
  };
  await act(async () => root.render(createElement(ProfilePage, props)));
  await act(async () => { await Promise.resolve(); });
  return { signOut, rerender: (a: AccountsView) => act(async () => root.render(createElement(ProfilePage, { ...props, data: { ...props.data, accounts: a } }))) };
}

const button = (scope: ParentNode, name: string) =>
  [...scope.querySelectorAll('button')].find(b => b.textContent?.trim() === name || b.getAttribute('aria-label') === name)!;
const item = (menu: ParentNode, name: string) =>
  [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(r => r.querySelector('.dropdown-value')?.textContent === name)!;
const press = (el: Element, type: 'pointerdown' | 'pointerup') =>
  act(async () => { el.dispatchEvent(new (window.PointerEvent ?? MouseEvent)(type, { bubbles: true, button: 0 } as PointerEventInit)); });

it('draws subscriptions wide and a saved API key as its own narrower card with its billing link', async () => {
  await open({ claude, codex });
  const panels = host.querySelectorAll('.pf-accounts > .pf-panel');
  expect([...panels].map(p => p.getAttribute('aria-label'))).toEqual(['Claude', 'Codex']);
  const key = host.querySelector<HTMLElement>('section.pf-key[aria-label="Claude API key"]')!;
  expect(key.textContent).toContain('API key');
  expect(key.textContent).toContain('Anthropic API');
  expect(key.querySelector('a')!.href).toBe('https://platform.claude.com/settings/billing');
  expect(host.querySelector('section.pf-key[aria-label="Codex API key"]')).toBeNull();
  expect(host.querySelector('[role="meter"]')?.getAttribute('aria-valuenow')).toBe('75');
  expect(host.querySelector('section[aria-label="Codex"]')?.textContent).toContain('Codex usage credits: 27.50');
  expect(host.textContent).not.toContain('Connect another account');
});

it('removes only after the whole hold, and a short press drains without removing', async () => {
  const { signOut } = await open({ claude, codex });
  const hold = button(host.querySelector('section[aria-label="Claude"]')!, 'Hold to sign out');
  await press(hold, 'pointerdown');
  expect(hold.classList.contains('is-holding')).toBe(true);
  expect(hold.textContent).toBe('Keep holding…');
  await act(async () => { vi.advanceTimersByTime(500); });
  await press(hold, 'pointerup');
  expect(hold.classList.contains('is-holding')).toBe(false);
  await act(async () => { vi.advanceTimersByTime(2000); });
  expect(signOut).not.toHaveBeenCalled();

  await press(hold, 'pointerdown');
  await act(async () => { vi.advanceTimersByTime(1100); });
  expect(signOut).toHaveBeenCalledWith(claude);
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Signed out of the default Claude login.');
  // Codex subscriptions are removable too now.
  expect(button(host.querySelector('section[aria-label="Codex"]')!, 'Hold to sign out')).toBeTruthy();
});

it('holding Space on a key card deletes the key from Keychain and the card goes', async () => {
  await open({ claude, codex });
  const card = host.querySelector<HTMLElement>('section.pf-key[aria-label="Claude API key"]')!;
  const hold = button(card, 'Hold to remove');
  await act(async () => { hold.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); });
  await act(async () => { vi.advanceTimersByTime(1100); });
  await act(async () => { await Promise.resolve(); });
  expect(bridge.setSettings).toHaveBeenCalledWith({ agentKey: { provider: 'claude', key: null } });
  expect(host.querySelector('section.pf-key')).toBeNull();
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Removed the Anthropic API key.');
});

it('adds an API key and a named subscription profile from the Add menu', async () => {
  const { rerender } = await open({ claude, codex });
  const menu = host.querySelector<HTMLElement>('[role="menu"][aria-label="Add an account or API key"]')!;
  expect([...menu.querySelectorAll('[role="menuitem"]')].map(r => r.querySelector('.dropdown-value')!.textContent))
    .toEqual(['Claude subscription', 'Codex subscription', 'Anthropic API key', 'OpenAI API key']);

  await act(async () => item(menu, 'OpenAI API key').click());
  const draft = host.querySelector<HTMLFormElement>('form.pf-key[aria-label="Add OpenAI API key"]')!;
  const field = draft.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'sk-test');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { draft.requestSubmit(); });
  await act(async () => { await Promise.resolve(); });
  expect(bridge.setSettings).toHaveBeenCalledWith({ agentKey: { provider: 'codex', key: 'sk-test' } });
  expect(host.querySelector('section.pf-key[aria-label="Codex API key"]')).not.toBeNull();

  await act(async () => item(menu, 'Claude subscription').click());
  const sub = host.querySelector<HTMLElement>('section.pf-draft[aria-label="Connect a Claude subscription"]')!;
  // The default login is already connected, so the draft starts on a new profile.
  expect(sub.querySelector<HTMLInputElement>('input[type="radio"]:disabled')).not.toBeNull();
  const name = sub.querySelector<HTMLInputElement>('input[aria-label="Profile name"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Work');
    name.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button(sub, 'Sign in in Terminal').click());
  expect(bridge.connectSubscription).toHaveBeenCalledWith('claude', 'Work');
  expect(sub.textContent).toContain('claude login Work');
  await rerender({ claude, codex, profiles: [{ ...claude, profile: 'Work', profileId: 'home:' + 'b'.repeat(64) }] });
  expect(host.querySelector('section.pf-draft')).toBe(sub);
  await rerender({ claude, codex, profiles: [{ ...claude, email: 'work@example.com', profile: 'Work', profileId: 'home:' + 'a'.repeat(64) }] });
  expect(host.querySelector('section.pf-draft')).toBeNull();
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Connected Claude · Work.');
});

it('says how to start when nothing is connected', async () => {
  settings = { agentKeys: { claude: false, codex: false }, acpAgents: [], acpPresets: [] };
  await open({ claude: out, codex: { ...out, provider: 'codex' } });
  expect(host.querySelector('.pf-accounts-empty')?.textContent).toContain('Add a subscription or an API key');
  expect(host.querySelector('.pf-accounts > button.pf-add')?.textContent).toContain('Add account');
});

it('checks on opening Settings and updates the displayed runtime from Agents', async () => {
  await open({ claude, codex });
  expect(bridge.nativeRuntimes).toHaveBeenCalledTimes(1);
  await act(async () => button(host, 'Agents').click());
  const group = host.querySelector('section[aria-label="Native runtimes"]')!;
  expect(group.textContent).toContain('1.2.3');
  expect(group.textContent).toContain('Update available · 1.2.4');
  expect(bridge.updateRuntime).not.toHaveBeenCalled();
  expect(group.textContent).toContain('This Mac’s login · other@example.com');
  bridge.updateRuntime.mockRejectedValueOnce(new Error('An update is already in progress.'));
  await act(async () => button(group, 'Update').click());
  expect(group.querySelector('[role="status"]')?.textContent).toContain('already in progress');
});

it('retries a failed release check and removes Update once the installed release is verified', async () => {
  bridge.nativeRuntimes.mockResolvedValueOnce([{ ...runtime, availability: { state: 'unknown', reason: 'Catalog unavailable' }, action: null }]);
  await open({ claude, codex });
  await act(async () => button(host, 'Agents').click());
  const group = host.querySelector('section[aria-label="Native runtimes"]')!;
  expect(group.textContent).toContain('Catalog unavailable');
  expect(button(group, 'Update')).toBeUndefined();
  await act(async () => button(group, 'Retry').click());
  expect(group.textContent).toContain('Update available · 1.2.4');
  expect(bridge.updateRuntime).not.toHaveBeenCalled();
  bridge.nativeRuntimes.mockResolvedValueOnce([{ ...runtime, version: '1.2.4', availability: { state: 'current' }, action: null }]);
  await act(async () => button(group, 'Update').click());
  expect(bridge.updateRuntime).toHaveBeenCalledWith('codex', 'canvas', '/fixture/codex', 'Homebrew', '1.2.4');
  expect(group.textContent).toContain('No update available');
  expect(button(group, 'Update')).toBeUndefined();
  expect(group.querySelector('[role="status"]')?.textContent).toBe('Installed version 1.2.4.');
});
