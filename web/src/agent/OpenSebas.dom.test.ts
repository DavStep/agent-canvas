// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { SessionView } from '../../../shared/types.ts';
import { OpenSebas } from './OpenSebas.tsx';

const { openExternal } = vi.hoisted(() => ({ openExternal: vi.fn(async (_url: string) => {}) }));
vi.mock('../bridge.ts', () => ({ openExternal }));

it('only copies the previewed session and opens the saved personal Dot link on explicit click', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const copy = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  const dialogPrototype = HTMLDialogElement.prototype;
  const restore = Object.getOwnPropertyDescriptors(dialogPrototype);
  Object.defineProperties(dialogPrototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    } },
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent === label)!;
  const changeLink = (value: string) => {
    const field = host.querySelector('input[type=url]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  try {
    const sessions = [
      { id: 'private-id', name: 'Fixture alpha', provider: 'codex', state: 'idle', branch: 'main', folder: '', lastPrompt: 'do not copy' },
      { id: 'other', name: 'Fixture beta', provider: 'claude', state: 'working', folder: '' },
    ] as SessionView[];
    await act(() => root.render(createElement(OpenSebas, { sessions })));
    expect(host.querySelectorAll('input')).toHaveLength(0);
    await act(() => button('Open Sebas').click());
    expect(button('Copy & open').disabled).toBe(true);
    await act(() => changeLink('https://example.com/dots?id=no'));
    await act(() => button('Open chat').click());
    expect(openExternal).not.toHaveBeenCalled();
    expect(host.querySelector('[role=status]')?.textContent).toContain('personal ChatGPT Dot link');
    const url = 'https://chatgpt.com/dots?id=demo-dot';
    await act(() => changeLink(url));
    await act(() => host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    const preview = host.querySelector('textarea')!.value;
    expect(preview).toBe('- Fixture alpha [codex] · idle · Branch: main');
    expect(copy).not.toHaveBeenCalled();
    await act(() => button('Copy & open').click());
    expect(copy).toHaveBeenCalledExactlyOnceWith(preview);
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(url);
    await act(() => button('Open Sebas').click());
    expect(host.querySelector<HTMLInputElement>('input[type=url]')?.value).toBe(url);
    expect(button('Copy & open').disabled).toBe(true);
  } finally {
    await act(() => root.unmount());
    host.remove();
    localStorage.clear();
    Reflect.deleteProperty(navigator, 'clipboard');
    for (const key of ['showModal', 'close']) {
      if (restore[key]) Object.defineProperty(dialogPrototype, key, restore[key]);
      else Reflect.deleteProperty(dialogPrototype, key);
    }
    vi.unstubAllGlobals();
  }
});
