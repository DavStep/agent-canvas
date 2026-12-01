// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { AssistantItem } from './AssistantItem.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
afterEach(() => { act(() => root.unmount()); host.remove(); });

function mount(text: string, onReply?: (value: string) => Promise<void>, streaming = false) {
  document.body.append(host);
  root = createRoot(host);
  const item = { id: 'answer', kind: 'assistant' as const, at: 0, text, streaming };
  act(() => root.render(createElement(AssistantItem, { item, onReply })));
}
const buttons = () => [...host.querySelectorAll('button')];

it('sends an explicit option to the current chat once and keeps code examples inert', async () => {
  const send = vi.fn().mockResolvedValue(undefined);
  mount('Details.\n\n~~~text\n\nSuggestion: example only\n~~~\n\n**Question:** Where?\n\n- Stage\n- Chat', send);
  expect(buttons().map(b => b.textContent)).toEqual(['Stage', 'Chat', 'Send reply']);
  const pick = buttons()[1]!;
  await act(async () => { pick.click(); pick.click(); });
  expect(send.mock.calls).toEqual([['Where?\n\nChat']]);
  expect(pick.disabled).toBe(true);
});

it('keeps a typed reply after a failed send and accepts a retry', async () => {
  const send = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(undefined);
  mount('Question: Which color?', send);
  const input = host.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Blue');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => buttons()[0]!.click());
  expect(host.querySelector('[role=alert]')?.textContent).toBe('Offline');
  expect(input.value).toBe('Blue');
  await act(async () => buttons()[0]!.click());
  expect(send).toHaveBeenLastCalledWith('Which color?\n\nBlue');
});

it('sends the displayed follow-up only on click and preserves its Markdown', async () => {
  const send = vi.fn().mockResolvedValue(undefined);
  mount('Suggestion: **Review** the result.', send);
  expect(host.querySelector('strong')?.textContent).toBe('Review');
  expect(send).not.toHaveBeenCalled();
  await act(async () => buttons()[0]!.click());
  expect(send.mock.calls).toEqual([['**Review** the result.']]);
});

it.each([false, true])('keeps non-actionable or streaming history as Markdown (%s)', streaming => {
  mount('Question: Where?\n\nSuggestion: Show details.', streaming ? vi.fn() : undefined, streaming);
  expect(buttons()).toHaveLength(0);
  expect(host.textContent).toContain('Question: Where?');
});
