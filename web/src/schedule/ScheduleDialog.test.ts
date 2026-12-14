// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { RESET_UNAVAILABLE, type ScheduleView } from '../../../shared/schedule/types.ts';
import { ScheduleDialog } from './ScheduleDialog.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('offers a correction for a legacy workflow reset without silently changing its trigger', async () => {
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  const edit: ScheduleView = {
    id: 's', title: 'Check', prompt: 'Run tests', target: { kind: 'workflow', cwd: '/work/a', workflow: 'check' },
    when: { kind: 'limitReset', repeat: false }, nextAt: null, status: 'paused', paused: true, by: 'owner',
    createdAt: 0, updatedAt: 0, done: false, failures: 0, history: [], node: null, targetLabel: 'Check',
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(ScheduleDialog, { edit, onClose() {} })));
    expect(host.textContent).toContain(RESET_UNAVAILABLE);
    expect(host.querySelector('input[value="limit"]')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    act(() => host.querySelector<HTMLInputElement>('input[value="once"]')!.click());
    expect(host.textContent).not.toContain(RESET_UNAVAILABLE);
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
