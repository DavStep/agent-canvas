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
