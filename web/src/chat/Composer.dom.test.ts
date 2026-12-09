// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { profileBridge } from '../bridge.ts';
import { readSettings } from '../settings.ts';
import { EMPTY_SETTINGS } from '../../../server/settingsFile.ts';
import { Composer, type ComposerProps } from './Composer.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it('accepts, dismisses and types over a hint, then clears before confirmation and restores a rejected send', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  let reject!: (reason: Error) => void;
  const send = vi.fn<ComposerProps['onSend']>().mockImplementationOnce(() => new Promise((_, no) => { reject = no; })).mockResolvedValue(undefined);
  const props: ComposerProps = { draftId: 'dom', suggestion: 'Run the tests', provider: 'codex', autoFocus: true, blocked: null,
    running: false, models: [], model: null, modes: [], mode: '', onSend: send, onStop: vi.fn(), onMode: vi.fn(), onModel: vi.fn() };
  const draw = async (p: ComposerProps) => { await act(async () => root.render(createElement(Composer, p))); };
  try {
    await draw(props);
    const field = host.querySelector('textarea')!;
    const key = (key: string, init?: KeyboardEventInit) => act(() => { field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })); });
    expect(field.placeholder).toBe('Run the tests');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'My own question');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(field.value).toBe('My own question');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, '');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    key('Enter'); key('Tab', { shiftKey: true }); key('ArrowRight', { isComposing: true });
    expect(field.value).toBe('');
    key('Escape');
    expect(field.placeholder).toBe('Message Codex…');
    expect(document.activeElement).toBe(field);
    await draw({ ...props, suggestion: 'Check formatting' });
    key('ArrowRight');
    expect(field.value).toBe('Check formatting');
    expect(send).not.toHaveBeenCalled();
    key('Enter'); key('Enter');
    expect(send).toHaveBeenCalledTimes(1);
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
    await act(async () => reject(new Error('Offline')));
    expect(field.value).toBe('Check formatting');
    const retry = host.querySelector<HTMLButtonElement>('[role="alert"] button')!;
    expect(retry.textContent).toBe('Retry');
    await act(async () => { retry.click(); retry.click(); });
    expect(send.mock.calls).toEqual([['Check formatting', []], ['Check formatting', []]]);
    expect(field.value).toBe('');
    key('Tab');
    expect(field.value).toBe('Check formatting');
    const settings = vi.spyOn(profileBridge, 'getSettings').mockResolvedValue({
      ...EMPTY_SETTINGS, agentKeys: { claude: false, codex: false }, acpAgents: [], acpPresets: [], openAtLogin: false, composerSuggestions: false,
    });
    await act(async () => { await readSettings(true); });
    await draw({ ...props, running: true, waiting: true, fill: { text: 'Another message' } });
    expect(host.querySelector('[data-testid="composer-status"]')?.textContent).toBe('Waiting for you');
    expect(host.querySelector('button[aria-label="Stop"]')).not.toBeNull();
    key('Enter');
    await act(async () => {});
    expect(send).toHaveBeenLastCalledWith('Another message', []);
    expect(field.placeholder).toBe('Message Codex…');
    key('Tab');
    expect(field.value).toBe('');
    settings.mockRestore();
  } finally { act(() => root.unmount()); host.remove(); }
});

it('takes a model and thinking pick while a turn runs, and says when it waits for the next turn', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const settings = vi.spyOn(profileBridge, 'getSettings').mockResolvedValue({
    ...EMPTY_SETTINGS, agentKeys: { claude: false, codex: false }, acpPresets: [], openAtLogin: false, composerSuggestions: false,
    availableModelProfiles: { claude: [] },
    acpAgents: [{ id: 'claude-acp', name: 'Claude Code (ACP)', command: 'claude-agent-acp', args: [], env: {}, icon: 'claude', path: null, install: '' }],
  });
  const onModel = vi.fn<ComposerProps['onModel']>().mockResolvedValue(undefined);
  const props: ComposerProps = { draftId: 'model-mid-turn', suggestion: null, autoFocus: false, provider: 'claude', blocked: null, running: true,
    models: [], model: 'claude-opus-5-5', effort: 'medium', modes: [], mode: '', onSend: vi.fn(), onStop: vi.fn(), onMode: vi.fn(), onModel };
  const draw = async (p: ComposerProps) => { await act(async () => root.render(createElement(Composer, p))); };
  const chip = () => host.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Model and thinking"]')!;
  const note = () => chip().querySelector('[data-testid="picker-note"]')?.textContent ?? null;
  // Opens the chip's menu (jsdom has no popover) and picks Opus High.
  const pickHigh = async () => {
    const menu = document.getElementById(chip().getAttribute('popovertarget')!)!;
    await act(async () => { menu.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open' })); });
    await act(async () => { host.querySelector<HTMLButtonElement>('[role="option"][value="claude-opus-5-5|high"]')!.click(); });
  };
  try {
    await act(async () => { await readSettings(true); });
    await draw(props);
    expect(chip().disabled).toBe(false);
    expect(note()).toBeNull();
    await pickHigh();
    expect(onModel).toHaveBeenCalledWith('claude-opus-5-5|high');
    await draw({ ...props, effort: 'high' });
    expect(note()).toBe('next turn');
    await draw({ ...props, effort: 'high', running: false });
    expect(note()).toBeNull();
    // Claude Code's ACP adapter applies the pick at once.
    await draw({ ...props, provider: 'acp', acpAgent: 'claude-acp', running: true });
    await pickHigh();
    expect(onModel).toHaveBeenCalledTimes(2);
    expect(note()).toBeNull();
  } finally { settings.mockRestore(); act(() => root.unmount()); host.remove(); }
});
