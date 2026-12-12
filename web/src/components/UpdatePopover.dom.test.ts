// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { session } from '../testSession.ts';
import type { RunView } from '../../../shared/runs.ts';

it('opens the editor, assigns an orphan, reports errors and retries the same review from the update popover', async () => {
  const updateApp = vi.fn(async (_action: string) => {}), runOp = vi.fn(async () => {});
  Object.assign(window, { canvas: { updateApp, runOp } });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  HTMLElement.prototype.hidePopover ??= () => {};
  const { UpdateButton } = await import('./UpdatePopover.tsx');
  const host = document.createElement('div');
  const root = createRoot(host);
  const onOpen = vi.fn();
  const editor = session({ id: 'editing', cwd: '/checkout', state: 'working', recentSteps: [
    { kind: 'edit', path: 'owned.ts', label: 'Edit owned.ts', status: 'done' },
  ] });
  const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent === label);
  const click = async (label: string) => act(async () => button(label)!.click());
  const render = async (runs: RunView[] = []) => act(async () => root.render(createElement(UpdateButton, {
    update: { status: 'available', failed: false, queued: true, roots: ['/checkout'], held: ['owned.ts', 'orphan.ts'],
      notes: { installed: '1.0.0', next: '1.0.1', releases: [] } },
    sessions: [editor], runs, onOpen, onUpdate() {},
  })));
  try {
    await render();
    await click('Edit reported by editing');
    expect(onOpen.mock.calls[0]?.[0]).toBe('editing');
    updateApp.mockRejectedValueOnce(new Error('Sign in to start a worker.'));
    await click('Assign review');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Sign in to start a worker.');
    await click('Assign review');
    expect(updateApp).toHaveBeenLastCalledWith('review');
    const run: RunView = { id: 'r', node: 'plan:r', updateReview: { installed: '1.0.0', files: ['orphan.ts'] }, target: { kind: 'new', cwd: '/checkout', provider: 'codex',
      model: null, effort: null, mode: null, title: 'Review app update files' }, folder: 'checkout', edges: [], mode: 'all', prompt: '',
      handOff: false, by: 'owner', createdAt: 0, status: 'blocked', reason: 'Did not start: fixture offline',
      failure: { canRetry: true, attempt: 1, reset: false, continued: false, canDismiss: false } };
    await render([run]);
    expect(button('Assign review')).toBeUndefined();
    expect(host.textContent).toContain(run.reason);
    await click('Retry review');
    expect(runOp).toHaveBeenCalledWith({ type: 'retryRun', id: 'r', attempt: 1 });
    await render([{ ...run, failure: undefined, status: 'started', node: 'worker', startedId: 'worker' }]);
    await click('Open review');
    expect(onOpen.mock.lastCall?.[0]).toBe('worker');
    await click('Check again');
    expect(updateApp).toHaveBeenLastCalledWith('check');
    expect(updateApp).not.toHaveBeenCalledWith('start');
  } finally { await act(async () => root.unmount()); }
});
