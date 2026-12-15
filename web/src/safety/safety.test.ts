// @vitest-environment jsdom
// The safety UI in the DOM: the card badge, the picker's truth per provider, Turbo's one-time
// explanation, and New session sending what was picked.
import { chooseOption, dropdownOptions } from '../components/dropdownTestUtils.ts';
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasBridge, ProviderOptions } from '../../../shared/bridge.ts';
import type { SafetyLevel } from '../../../shared/safety.ts';
import { SafetyBadge } from './SafetyBadge.tsx';
import { PermissionsPicker } from './PermissionsPicker.tsx';
import { turboExplained } from './turbo.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPTIONS: ProviderOptions = {
  models: [{ id: 'default', label: 'Default', isDefault: true }], model: 'default', effort: null, mode: 'auto',
  modes: [{ id: 'auto', label: 'Auto' }, { id: 'default', label: 'Ask' }, { id: 'plan', label: 'Plan' }, { id: 'bypassPermissions', label: 'Bypass' }],
};
let newSession: ReturnType<typeof vi.fn<CanvasBridge['newSession']>>;
let NewSessionDialog: typeof import('../newSession/NewSessionDialog.tsx').NewSessionDialog;

beforeAll(async () => {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  (HTMLElement.prototype as { hidePopover?: () => void }).hidePopover ??= function hidePopover() {};
  newSession = vi.fn<CanvasBridge['newSession']>();
  (window as { canvas?: Partial<CanvasBridge> }).canvas = {
    options: async provider => provider === 'codex' ? { ...OPTIONS, mode: 'full-access',
      modes: ['read-only', 'auto', 'full-access'].map(id => ({ id, label: id })) } : OPTIONS, pickFolder: async () => null, newSession, existingFolders: async (paths) => paths,
    getSettings: async () => ({ agentConnection: 'claude-login', defaults: {}, shownModels: { claude: null, codex: null }, acpPresets: [], acpAgents: [
      { id: 'rock', name: 'Claude Rockbite', command: 'claude-agent-acp', path: '/bin/claude-agent-acp', args: [], env: {}, showInNewSession: true },
      { id: 'el', name: 'El Codex', command: 'codex-acp', path: '/bin/codex-acp', args: [], env: { CODEX_HOME: '/fixture' }, showInNewSession: true },
    ] }) as unknown as Awaited<ReturnType<CanvasBridge['getSettings']>>,
  };
  ({ NewSessionDialog } = await import('../newSession/NewSessionDialog.tsx'));
});

let root: Root | null = null;
beforeEach(() => { localStorage.clear(); newSession.mockReset(); newSession.mockResolvedValue('card-1'); });
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

async function mount(el: ReturnType<typeof createElement>): Promise<void> {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => { root!.render(createElement(StrictMode, null, el)); });
}
const click = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).click(); });
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name);
const permissions = () => document.querySelector<HTMLButtonElement>('[role="combobox"]:is([aria-label="Permissions"], [aria-label="Canvas safety"])')!;
const select = (value: string) => chooseOption(permissions(), value);
const explanation = () => document.querySelector('[data-testid="turbo-explanation"]');

describe('the card badge', () => {
  const badge = async (safety: SafetyLevel | undefined) => {
    await mount(createElement(SafetyBadge, { session: { provider: 'claude', ...(safety ? { safety } : {}) } }));
    return document.querySelector('[data-safety-badge]');
  };

  it('Strict and Turbo show an icon and the word, with what the level does in the tooltip', async () => {
    const strict = await badge('strict');
    expect(strict?.textContent).toBe('Strict');
    expect(strict?.querySelector('svg')).not.toBeNull();
    expect(strict?.getAttribute('title')).toBe('Strict · Claude asks before anything that changes something, and its commands run in a sandbox with no network.');
    act(() => root?.unmount());
    const turbo = await badge('turbo');
    expect(turbo?.textContent).toBe('Full access');
    expect(turbo?.getAttribute('aria-label')).toMatch(/^Safety: Full access · Claude never asks/);
  });

  it('Auto, and a session with no level, draw nothing', async () => {
    expect(await badge('auto')).toBeNull();
    act(() => root?.unmount());
    expect(await badge(undefined)).toBeNull();
  });
});

describe('the New session permissions menu', () => {
  const open = async () => {
    await mount(createElement(NewSessionDialog, { sessions: [], layout: { version: 1, zones: [], assignments: {} }, cwd: '/work/alpha', onClose: () => {}, onStarted: () => {} }));
    await act(async () => { await Promise.resolve(); });
    // The dialog opens on the orchestrator, which has no permissions menu: choose Claude.
    await click(button('Claude'));
    await act(async () => { await Promise.resolve(); });
    const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="First message"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Fix the build');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('shows one permissions menu with the three levels and starts with the configured default', async () => {
    await open();
    expect(dropdownOptions(permissions()).map(o => o.textContent)).toEqual(['Strict', 'Auto', 'Full access']);
    expect(document.querySelectorAll('[role="combobox"]:is([aria-label="Permissions"], [aria-label="Canvas safety"])')).toHaveLength(1);
    expect(document.querySelector('[data-testid="safety-picker"]')).toBeNull();
    await click(button('Start'));
    expect(newSession).toHaveBeenCalledWith(expect.objectContaining({ mode: 'auto' }), undefined);
    expect(newSession.mock.calls[0]![0]).not.toHaveProperty('safety');
  });

  it('leaves Strict for Auto with the provider\'s own mode', async () => {
    await open();
    await select('strict');
    await select('auto');
    expect(permissions().value).toBe('auto');
    await click(button('Start'));
    expect(newSession).toHaveBeenCalledWith(expect.objectContaining({ mode: 'auto' }), undefined);
    expect(newSession.mock.calls[0]![0]).not.toHaveProperty('safety');
  });

  it.each(['Claude', 'Codex', 'Claude Rockbite', 'El Codex'])('binds Auto after Strict and Full access for %s', async name => {
    await open();
    await click(button(name));
    const named = name.includes(' ');
    expect(permissions().getAttribute('aria-label')).toBe('Permissions');
    expect(permissions().value).toBe('auto');
    expect(dropdownOptions(permissions()).map(o => o.textContent)).toEqual(['Strict', 'Auto', 'Full access']);
    await select('turbo');
    await click(button('Allow full access'));
    expect(permissions().value).toBe('turbo');
    await select('auto');
    expect(permissions().value).toBe('auto');
    await select('strict');
    await select('auto');
    expect(permissions().querySelector('.dropdown-value')?.textContent).toBe('Auto');
    await click(button('Start'));
    expect(newSession.mock.calls[0]![0]).toMatchObject({ mode: named ? null : 'auto', provider: named ? 'acp' : name.toLowerCase() });
    expect(newSession.mock.calls[0]![0].safety ?? 'auto').toBe('auto');
  });

  it('drops Full access on a profile switch even when the new config grants it', async () => {
    await open();
    await select('turbo');
    await click(button('Allow full access'));
    await click(button('Codex'));
    expect(permissions().value).toBe('auto');
    await click(button('Start'));
    expect(newSession.mock.calls[0]![0]).toMatchObject({ provider: 'codex', mode: 'auto' });
  });

  it('sends Strict with its provider mode', async () => {
    await open();
    await select('strict');
    expect(permissions().title).toContain('sandbox with no network');
    await click(button('Start'));
    expect(newSession).toHaveBeenCalledWith(expect.objectContaining({ safety: 'strict', mode: 'default' }), undefined);
  });

  it('confirms full access once and preserves the previous permission on cancel', async () => {
    await open();
    await select('strict');
    await select('turbo');
    expect(explanation()?.textContent).toContain('without asking');
    await click(explanation()?.querySelector('.t-btn.ghost'));
    expect(permissions().value).toBe('strict');
    expect(turboExplained()).toBe(false);
    await select('turbo');
    await click(button('Allow full access'));
    expect(permissions().value).toBe('turbo');
    await select('auto');
    await select('turbo');
    expect(explanation()).toBeNull();
    await click(button('Start'));
    expect(newSession).toHaveBeenCalledWith(expect.objectContaining({ safety: 'turbo', mode: 'bypassPermissions' }), undefined);
  });

  it('hides permissions for a new orchestrator', async () => {
    await open();
    await click(button('Orchestrator'));
    expect(permissions()).toBeNull();
  });
});

describe('provider permissions', () => {
  it('shows Full access once for a Codex config that already grants it', async () => {
    await mount(createElement(PermissionsPicker, { provider: 'codex', level: 'auto', own: 'full-access', mode: 'full-access',
      modes: [{ id: 'auto', label: 'Auto' }, { id: 'full-access', label: 'Full access' }], disabled: false, onMode: vi.fn(), onSafety: vi.fn() }));
    expect(permissions().querySelector('.dropdown-value')?.textContent).toBe('Full access');
    expect(dropdownOptions(permissions()).map(o => o.textContent)).toEqual(['Strict', 'Auto', 'Full access']);
  });

  it('Auto under a Codex config that grants full access picks the sandboxed preset', async () => {
    const onMode = vi.fn(); const onSafety = vi.fn();
    await mount(createElement(PermissionsPicker, { provider: 'codex', level: 'auto', own: 'full-access', mode: 'full-access',
      modes: [{ id: 'auto', label: 'Auto' }, { id: 'full-access', label: 'Full access' }], disabled: false, onMode, onSafety }));
    await select('auto');
    expect(onMode).not.toHaveBeenCalled();
    expect(onSafety).toHaveBeenCalledWith('auto');
  });

  it.each([{ modes: [] }, { modes: [{ id: 'plan', label: 'Plan' }] }])('offers ACP permissions independently of available agent modes (%j)', async ({ modes }) => {
    const onSafety = vi.fn();
    await mount(createElement(PermissionsPicker, { provider: 'acp', level: 'auto', modes, mode: modes[0]?.id ?? null,
      disabled: false, onMode: vi.fn(), onSafety }));
    expect(dropdownOptions(permissions()).map(o => o.textContent)).toEqual(['Strict', 'Auto', 'Full access']);
    expect(!!document.querySelector('[aria-label="Agent mode"]')).toBe(modes.length > 0);
    await select('strict');
    expect(onSafety).toHaveBeenCalledWith('strict');
  });
});

describe("Claude Code's ACP adapter: one Permissions chip, three levels", () => {
  const CLAUDE = [{ id: 'default', label: 'Manual' }, { id: 'acceptEdits', label: 'Accept edits' }, { id: 'plan', label: 'Plan' },
    { id: 'auto', label: 'Auto' }, { id: 'bypassPermissions', label: 'Bypass permissions' }];
  const picker = (over: Partial<Parameters<typeof PermissionsPicker>[0]> = {}) => createElement(PermissionsPicker, {
    provider: 'acp', adapter: 'claude', level: 'auto', mode: 'auto', modes: CLAUDE, disabled: false, onMode: vi.fn(), onSafety: vi.fn(), ...over,
  });
  const chip = () => document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Permissions"]')!;

  it('offers the same three levels as New session, with no Agent mode chip', async () => {
    await mount(picker());
    expect(document.querySelectorAll('[role="combobox"]')).toHaveLength(1);
    expect(chip().querySelector('.dropdown-value')?.textContent).toBe('Auto');
    expect(dropdownOptions(chip()).map(o => o.textContent)).toEqual(['Strict', 'Auto', 'Full access']);
  });

  it('Strict keeps Claude’s mode; Auto from Strict’s Manual gives Claude’s Auto back', async () => {
    const onMode = vi.fn(); const onSafety = vi.fn();
    await mount(picker({ level: 'strict', mode: 'plan', onMode, onSafety }));
    expect(chip().querySelector('.dropdown-value')?.textContent).toBe('Strict (Plan)');
    await chooseOption(chip(), 'auto');
    expect(onMode).not.toHaveBeenCalled();
    expect(onSafety).toHaveBeenCalledWith('auto');
    act(() => root?.unmount());
    onMode.mockClear(); onSafety.mockClear();
    await mount(picker({ level: 'strict', mode: 'default', onMode, onSafety }));
    await chooseOption(chip(), 'auto');
    expect(onMode).not.toHaveBeenCalled();
    expect(onSafety).toHaveBeenCalledWith('auto');
    act(() => root?.unmount());
    onMode.mockClear(); onSafety.mockClear();
    await mount(picker({ onMode, onSafety }));
    await chooseOption(chip(), 'strict');
    expect(onSafety).toHaveBeenCalledWith('strict');
    expect(onMode).not.toHaveBeenCalled();
  });

  it('Full access is Turbo and Claude’s Bypass, after the one-time confirmation; Strict leaves Bypass for Manual', async () => {
    localStorage.clear();
    const onMode = vi.fn(); const onSafety = vi.fn();
    await mount(picker({ onMode, onSafety }));
    await chooseOption(chip(), 'turbo');
    await click(button('Allow full access'));
    expect(onSafety).toHaveBeenCalledWith('turbo');
    expect(onMode).not.toHaveBeenCalled();
    act(() => root?.unmount());
    onMode.mockClear(); onSafety.mockClear();
    await mount(picker({ level: 'turbo', mode: 'bypassPermissions', onMode, onSafety }));
    expect(chip().querySelector('.dropdown-value')?.textContent).toBe('Full access');
    await chooseOption(chip(), 'strict');
    expect(onMode).not.toHaveBeenCalled();
    expect(onSafety).toHaveBeenCalledWith('strict');
    act(() => root?.unmount());
    onMode.mockClear(); onSafety.mockClear();
    await mount(picker({ level: 'turbo', mode: 'bypassPermissions', onMode, onSafety }));
    await chooseOption(chip(), 'auto');
    expect(onMode).not.toHaveBeenCalled();
    expect(onSafety).toHaveBeenCalledWith('auto');
  });

  it('other ACP agents keep Agent mode and Canvas safety apart', async () => {
    await mount(picker({ adapter: null }));
    expect(document.querySelector('[aria-label="Agent mode"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Canvas safety"]')).not.toBeNull();
  });
});

describe('a pick that waits for the next turn', () => {
  const CODEX = [{ id: 'read-only', label: 'Read only' }, { id: 'auto', label: 'Auto' }, { id: 'full-access', label: 'Full access' }];
  const picker = (over: Partial<Parameters<typeof PermissionsPicker>[0]> = {}) => createElement(PermissionsPicker, {
    provider: 'codex', level: 'turbo', mode: 'full-access', modes: CODEX, disabled: false, onMode: vi.fn(), onSafety: vi.fn(), ...over,
  });
  it('keeps the full value beside a clock and explains the timing in the menu and tooltip', async () => {
    await mount(picker({ next: { allowing: true } }));
    const chip = permissions();
    expect(chip.textContent).toBe('Full access');
    expect(chip.querySelector('.sf-icon.is-turbo')).not.toBeNull();
    expect(chip.querySelector('.card-icon')).not.toBeNull();
    expect(chip.querySelector('.dropdown-chevron')).toBeNull();
    expect(chip.title).toBe('Codex switches to Full access next turn. Until then, Agent canvas approves new permission requests.');
    expect(chip.getAttribute('aria-description')).toBe(chip.title);
    dropdownOptions(chip);
    expect(document.querySelector('.dropdown-empty')?.textContent).toBe(chip.title);
  });

  it('a lower pick that waits says the turn keeps what it started with', async () => {
    await mount(picker({ level: 'auto', mode: 'auto', next: { allowing: false } }));
    expect(permissions().textContent).toBe('Auto');
    expect(permissions().title).toBe('Codex switches to Auto next turn. This turn keeps its original permissions.');
  });

  it('restores the chevron and clears the hint when the turn ends with the menu open', async () => {
    await mount(picker({ next: { allowing: true } }));
    dropdownOptions(permissions());
    await act(async () => root!.render(createElement(StrictMode, null, picker({ next: null }))));
    expect(permissions().querySelector('.dropdown-chevron')).not.toBeNull();
    expect(permissions().getAttribute('aria-description')).toBeNull();
    expect(document.querySelector('.dropdown-empty')).toBeNull();
  });

  it('the menu shows the session’s state, not the click: a change that was not applied leaves it where it was', async () => {
    const onSafety = vi.fn();
    await mount(picker({ onSafety }));
    await select('auto');
    expect(onSafety).toHaveBeenCalledWith('auto');
    // Nothing changed the session (the apply failed): the control is back on what it runs under.
    expect(permissions().value).toBe('turbo');
    expect(permissions().querySelector('.dropdown-value')?.textContent).toBe('Full access');
  });
});
