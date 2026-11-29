// @vitest-environment jsdom
// The safety UI in the DOM: the card badge, the picker's truth per provider, Turbo's one-time
// explanation, and New session sending what was picked.
import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasBridge, ProviderOptions } from '../../../shared/bridge.ts';
import type { ChatState } from '../../../shared/chat.ts';
import type { SafetyLevel } from '../../../shared/safety.ts';
import { SafetyBadge } from './SafetyBadge.tsx';
import { SafetyPicker } from './SafetyPicker.tsx';
import { useChatSafety, type ChatSafety } from './ChatSafety.tsx';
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
    options: async () => OPTIONS, pickFolder: async () => null, newSession,
    getSettings: async () => ({ agentConnection: 'claude-login', defaults: {}, shownModels: { claude: null, codex: null }, acpPresets: [], acpAgents: [] }) as unknown as Awaited<ReturnType<CanvasBridge['getSettings']>>,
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
const level = (l: SafetyLevel) => document.querySelector<HTMLButtonElement>(`[data-testid="safety-picker"] [data-safety="${l}"]`)!;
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
    expect(turbo?.textContent).toBe('Turbo');
    expect(turbo?.getAttribute('aria-label')).toMatch(/^Safety: Turbo · Claude never asks/);
  });

  it('Auto, and a session with no level, draw nothing', async () => {
    expect(await badge('auto')).toBeNull();
    act(() => root?.unmount());
    expect(await badge(undefined)).toBeNull();
  });
});

describe('the picker tells the truth per provider', () => {
  const pick = async (provider: 'claude' | 'codex' | 'acp', name: string, lvl: SafetyLevel, mode: string | null = null, own: string | null = null) => {
    await mount(createElement(SafetyPicker, { provider, name, level: lvl, mode, own, onPick: () => {} }));
    const text = document.querySelector('[data-testid="safety-picker"]')!.textContent!;
    act(() => root?.unmount());
    root = null;
    return text;
  };

  it('offers Strict, Auto and Turbo, with the current one checked', async () => {
    await mount(createElement(SafetyPicker, { provider: 'claude', name: 'Claude', level: 'auto', mode: 'auto', onPick: () => {} }));
    const radios = [...document.querySelectorAll('[data-testid="safety-picker"] [role="radio"]')];
    expect(radios.map((r) => r.textContent)).toEqual(['Strict', 'Auto', 'Turbo']);
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
  });

  it('Claude Strict names its sandbox and what the sandbox does not cover', async () => {
    const text = await pick('claude', 'Claude', 'strict', 'default');
    expect(text).toContain('Claude asks before anything that changes something, and its commands run in a sandbox with no network.');
    expect(text).toContain('Not enforced: Claude’s own file and web tools are not sandboxed');
    expect(text).toContain('Claude Code’s own sandbox (Seatbelt)');
  });

  it('Codex Strict names approval policy untrusted and its permissions profile', async () => {
    const text = await pick('codex', 'Codex', 'strict', 'auto');
    expect(text).toContain('Approval policy untrusted with Codex’s own sandbox (Seatbelt)');
    expect(text).toContain('Enforced: Commands have no network.');
  });

  it('Codex Auto over a full-access config says so, rather than promising a sandbox', async () => {
    const text = await pick('codex', 'Codex', 'auto', 'full-access', 'full-access');
    expect(text).toContain('Auto follows your Codex config, which gives full access and never asks.');
  });

  it('an ACP agent is told apart: what Agent canvas enforces, and "not enforced for this agent" where it cannot', async () => {
    const text = await pick('acp', 'Gemini CLI', 'strict');
    expect(text).toContain('Its own tools are not enforced.');
    expect(text).toContain('Not enforced for this agent: whatever Gemini CLI does with its own built-in tools');
    expect(text).toContain('sandbox-exec');
  });
});

describe('New session: the level picker and Turbo’s one-time explanation', () => {
  const open = async () => {
    await mount(createElement(NewSessionDialog, { sessions: [], layout: { version: 1, zones: [], assignments: {} }, cwd: '/work/alpha', onClose: () => {}, onStarted: () => {} }));
    await act(async () => { await Promise.resolve(); });
    const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="First message"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Fix the build');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const mode = () => document.querySelector<HTMLSelectElement>('select[aria-label="Permissions"]')!.value;

  it('starts in Auto and sends no level when the control is never touched', async () => {
    await open();
    expect(level('auto').getAttribute('aria-checked')).toBe('true');
    await click(button('Start'));
    expect(newSession).toHaveBeenLastCalledWith({ provider: 'claude', cwd: '/work/alpha', model: null, effort: null, mode: 'auto', text: 'Fix the build', images: [] }, undefined);
  });

  it('Strict moves the mode to Ask and is sent with the request, without any explanation', async () => {
    await open();
    await click(level('strict'));
    expect(explanation()).toBeNull();
    expect(mode()).toBe('default');
    expect(document.querySelector('[data-testid="safety-summary"]')?.textContent).toMatch(/sandbox with no network/);
    await click(button('Start'));
    expect(newSession).toHaveBeenLastCalledWith(expect.objectContaining({ safety: 'strict', mode: 'default' }), undefined);
  });

  it('Turbo first explains what it removes; Cancel leaves the session in Auto and explains again next time', async () => {
    await open();
    await click(level('turbo'));
    expect(explanation()?.textContent).toContain('Turn on Turbo for this session?');
    expect(explanation()?.textContent).toContain('Approval prompts: commands, edits and web requests run without waiting for you.');
    expect(explanation()?.textContent).toContain('sessions an agent starts never get Turbo');
    // Nothing is Turbo until its own button is pressed.
    expect(level('turbo').getAttribute('aria-checked')).toBe('false');
    await click(explanation()!.querySelector('.t-btn.ghost'));
    expect(explanation()).toBeNull();
    expect(level('auto').getAttribute('aria-checked')).toBe('true');
    expect(mode()).toBe('auto');
    expect(turboExplained()).toBe(false);
    await click(level('turbo'));
    expect(explanation()).not.toBeNull();
  });

  it('confirmed once, Turbo is on with Bypass and sent; the explanation is not shown a second time', async () => {
    await open();
    await click(level('turbo'));
    await click(button('Turn on Turbo'));
    expect(explanation()).toBeNull();
    expect(level('turbo').getAttribute('aria-checked')).toBe('true');
    expect(mode()).toBe('bypassPermissions');
    expect(turboExplained()).toBe(true);
    await click(button('Start'));
    expect(newSession).toHaveBeenLastCalledWith(expect.objectContaining({ safety: 'turbo', mode: 'bypassPermissions' }), undefined);
    // Back to Auto and to Turbo again: straight through this time.
    await click(level('auto'));
    expect(mode()).toBe('auto');
    await click(level('turbo'));
    expect(explanation()).toBeNull();
    expect(level('turbo').getAttribute('aria-checked')).toBe('true');
  });

  it('Bypass picked in the Permissions menu is Turbo too, and goes through the same explanation', async () => {
    await open();
    const select = document.querySelector<HTMLSelectElement>('select[aria-label="Permissions"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'bypassPermissions');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(explanation()).not.toBeNull();
    expect(level('turbo').getAttribute('aria-checked')).toBe('false');
    await click(button('Turn on Turbo'));
    expect(level('turbo').getAttribute('aria-checked')).toBe('true');
    expect(mode()).toBe('bypassPermissions');
  });

  it('the orchestrator has no level to pick', async () => {
    await open();
    await click(button('Orchestrator'));
    expect(document.querySelector('[data-testid="safety-picker"]')).toBeNull();
  });
});

describe('the chat header’s control', () => {
  const setSafety = vi.fn<(l: SafetyLevel) => Promise<void>>();
  const setMode = vi.fn<(m: string) => Promise<void>>();
  let api: ChatSafety;
  function Host({ state }: { state: Pick<ChatState, 'provider' | 'safety' | 'mode' | 'ownMode' | 'acp'> | null }) {
    api = useChatSafety({ state, setSafety, setMode });
    return createElement('div', null, api.control, api.dialog);
  }
  const header = async (state: Parameters<typeof Host>[0]['state']) => {
    setSafety.mockReset(); setSafety.mockResolvedValue();
    setMode.mockReset(); setMode.mockResolvedValue();
    await mount(createElement(Host, { state }));
    return document.querySelector<HTMLButtonElement>('[data-testid="chat-safety"]');
  };
  const item = (l: SafetyLevel) => document.querySelector<HTMLButtonElement>(`.sf-menu [data-safety="${l}"]`)!;

  it('Auto is a quiet icon; Strict and Turbo show their word', async () => {
    const auto = await header({ provider: 'claude', safety: 'auto', mode: 'auto' });
    expect(auto?.textContent).toBe('');
    expect(auto?.getAttribute('aria-label')).toBe('Safety: Auto');
    act(() => root?.unmount());
    expect((await header({ provider: 'claude', safety: 'strict', mode: 'default' }))?.textContent).toBe('Strict');
    act(() => root?.unmount());
    expect((await header({ provider: 'codex', safety: 'turbo', mode: 'full-access' }))?.textContent).toBe('Turbo');
  });

  it('a coordinator’s chat, which has no level, has no control', async () => {
    expect(await header({ provider: 'claude', mode: 'bypassPermissions' })).toBeNull();
  });

  it('its menu says what the current level enforces for this provider, and what it does not', async () => {
    await header({ provider: 'acp', safety: 'strict', mode: '', acp: { id: 'gemini', name: 'Gemini CLI', icon: 'agent' } });
    const truth = document.querySelector('[data-testid="safety-truth"]')!.textContent!;
    expect(truth).toContain('Not enforced for this agent');
    expect(truth).toContain('terminal/create wrapped in sandbox-exec');
  });

  it('lowering is one click; Turbo goes through the explanation, and Cancel changes nothing', async () => {
    await header({ provider: 'claude', safety: 'auto', mode: 'auto' });
    await click(item('strict'));
    expect(setSafety).toHaveBeenLastCalledWith('strict');
    await click(item('turbo'));
    expect(explanation()).not.toBeNull();
    expect(setSafety).toHaveBeenCalledTimes(1);
    await click(explanation()!.querySelector('.t-btn.ghost'));
    expect(setSafety).toHaveBeenCalledTimes(1);
    await click(item('turbo'));
    await click(button('Turn on Turbo'));
    expect(setSafety).toHaveBeenLastCalledWith('turbo');
  });

  it('Bypass picked in the composer’s mode menu asks first too; an ordinary mode does not', async () => {
    await header({ provider: 'claude', safety: 'auto', mode: 'auto' });
    await act(async () => { await api.setMode('plan'); });
    expect(setMode).toHaveBeenLastCalledWith('plan');
    let done = false;
    await act(async () => { void api.setMode('bypassPermissions').then(() => { done = true; }); });
    expect(explanation()).not.toBeNull();
    expect(setMode).toHaveBeenCalledTimes(1);
    await click(explanation()!.querySelector('.t-btn.ghost'));
    expect(done).toBe(true);
    expect(setMode).toHaveBeenCalledTimes(1);
  });

  it('Full access that is simply the owner’s Codex config is not Turbo: no explanation', async () => {
    await header({ provider: 'codex', safety: 'auto', mode: 'auto', ownMode: 'full-access' });
    await act(async () => { await api.setMode('full-access'); });
    expect(explanation()).toBeNull();
    expect(setMode).toHaveBeenLastCalledWith('full-access');
  });

  it('a refused change is shown in the menu', async () => {
    await header({ provider: 'claude', safety: 'auto', mode: 'auto' });
    setSafety.mockRejectedValueOnce(new Error('This session cannot change level now'));
    await click(item('strict'));
    expect(document.querySelector('.sf-menu [role="alert"]')?.textContent).toBe('This session cannot change level now');
  });
});
