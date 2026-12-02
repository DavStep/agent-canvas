// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChatItem } from '../../../shared/chat.ts';
import { ApprovalCard, type ApprovalItem } from './ApprovalCard.tsx';
import { Thread, type ThreadProps } from './Thread.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function mount() {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const answer = vi.fn<ThreadProps['onAnswerApproval']>().mockResolvedValue(undefined);
  function render(...statuses: ApprovalItem['status'][]) {
    const items: ChatItem[] = statuses.flatMap((status, i): ChatItem[] => [
      { kind: 'tool', id: 'tool-' + i, tool: 'command', name: 'Bash', target: 'command ' + i,
        at: i, status: status === 'pending' ? 'waiting' : 'done', diffs: [], output: null, exitCode: null },
      { kind: 'approval', id: 'ask-' + i, toolItemId: 'tool-' + i, title: 'Allow this command?',
        detail: 'Request ' + i, at: i, alwaysLabel: i === 2 ? 'this session' : null, status },
    ]);
    act(() => root.render(createElement(Thread, {
      sessionId: 'fixture', provider: 'codex', creatureState: 'working', items, now: 100, resting: false,
      pickedTool: null, hasOlder: false, onSelectTool: vi.fn(), onLoadOlder: vi.fn(),
      onAnswerApproval: answer, onAnswerQuestion: vi.fn(),
    })));
  }
  function card(command: number, count?: string) {
    const cards = host.querySelectorAll<HTMLElement>('.t-ask');
    expect(cards).toHaveLength(1);
    const active = cards[0]!;
    expect(active.querySelector('.t-ask-command')?.textContent).toBe('command ' + command);
    expect(active.querySelector('.t-ask-state')?.textContent).toBe(count ? 'Waiting for you · ' + count : 'Waiting for you');
    return active;
  }
  return { answer, render, card };
}

it('shows one approval, advances on provider updates and routes each decision to the displayed request', async () => {
  const { answer, render, card } = mount();
  render('denied', 'pending', 'pending', 'pending');
  const first = card(1, '1 of 3');
  expect(first.querySelector('.outline')).toBeNull();
  await act(async () => first.querySelector<HTMLButtonElement>('.allow')!.click());
  expect(answer.mock.calls).toEqual([['ask-1', 'allow']]);
  expect(card(1, '1 of 3')).toBe(first);

  render('denied', 'allowed', 'pending', 'pending');
  const next = card(2, '2 of 3');
  expect(document.activeElement).toBe(next);
  await act(async () => { next.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', repeat: true })); });
  expect(answer).toHaveBeenCalledTimes(1);
  await act(async () => next.querySelector<HTMLButtonElement>('.outline')!.click());
  render('denied', 'allowed', 'allowedAlways', 'pending');
  const last = card(3, '3 of 3');
  await act(async () => { last.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })); });
  expect(answer.mock.calls).toEqual([['ask-1', 'allow'], ['ask-2', 'allowAlways'], ['ask-3', 'deny']]);
  render('denied', 'allowed', 'allowedAlways', 'denied');
  expect(host.querySelector('.t-ask')).toBeNull();
  expect([...host.querySelectorAll('.t-asked-status')].map(el => el.textContent)).toEqual([
    'Denied', 'Allowed', 'Always allowed · this session', 'Denied',
  ]);
});

it('keeps a failed request available and updates the queue for arrivals and expirations', async () => {
  const { answer, render, card } = mount();
  render('pending');
  const active = card(0);
  render('pending', 'pending', 'pending');
  expect(card(0, '1 of 3')).toBe(active);
  answer.mockRejectedValueOnce(new Error('Try again'));
  await act(async () => active.querySelector<HTMLButtonElement>('.allow')!.click());
  expect(active.querySelector('[role="alert"]')?.textContent).toBe('Try again');
  render('pending', 'expired', 'pending');
  expect(card(0, '1 of 2')).toBe(active);
  expect(active.querySelector<HTMLButtonElement>('.allow')!.disabled).toBe(false);
  render('expired', 'expired', 'pending');
  expect(card(2, '2 of 2').querySelector('[role="alert"]')).toBeNull();
  expect(answer).toHaveBeenCalledTimes(1);
  render('expired', 'expired', 'expired');
  render('expired', 'expired', 'expired', 'pending');
  card(3);
});

it('expands and copies the exact command without answering the active request', async () => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const command = "cat > '/tmp/a b' <<'END'\n" + '# text & < >\n'.repeat(682) + 'END';
  const answer = vi.fn();
  const item: ApprovalItem = { kind: 'approval', id: 'cmd', at: 0, status: 'pending',
    title: 'Allow this command?', toolItemId: null, detail: '', alwaysLabel: null, info: {kind:'command', command} };
  const writeText = vi.fn().mockResolvedValue(undefined);
  const clipboard = vi.spyOn(window, 'navigator', 'get').mockReturnValue(Object.assign(Object.create(navigator), {clipboard:{writeText}}));
  try {
    act(() => root.render(createElement(ApprovalCard, { item, tool: null, onAnswer: answer })));
    const toggle = host.querySelector<HTMLButtonElement>('[aria-expanded]')!;
    const pre = host.querySelector('pre')!;
    expect(pre.textContent).not.toBe(command);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Copy full command"]')!.click());
    expect(writeText).toHaveBeenCalledWith(command);
    act(() => toggle.click());
    expect(pre.textContent).toBe(command);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(answer).not.toHaveBeenCalled();
  } finally { clipboard.mockRestore(); }
});
