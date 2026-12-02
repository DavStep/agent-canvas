// @vitest-environment jsdom
// The workflow row on a step's card (state, the owner's buttons, clicks kept off the card) and
// Settings → Workflows (the list as chains of steps, the editor checking a draft as it is typed,
// starting a run as the owner).
import { dropdownOptions } from '../components/dropdownTestUtils.ts';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CanvasBridge } from '../../../shared/bridge.ts';
import type { WorkflowRequest, WorkflowRunView, WorkflowState, WorkflowView } from '../../../shared/workflows.ts';
import { BUILTIN_WORKFLOWS } from '../../../server/workflows/defaults.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FOLDER = '/Users/demo/Documents/garden-sim';
const run: WorkflowRunView = {
  id: 'wf-1', workflowId: 'fix-a-bug', name: 'Fix a bug', folder: FOLDER, task: 'Login fails', by: 'owner', createdAt: 1, status: 'blocked', reason: '“Reproduce” failed',
  steps: [
    { id: 'reproduce', title: 'Reproduce', index: 0, state: 'failed', reason: 'Failed: two tests still fail', node: 's1', sessionId: 's1', review: false, after: [], provider: 'claude', safety: 'auto', actions: ['retry', 'skip'] },
    { id: 'fix', title: 'Fix', index: 1, state: 'blocked', reason: 'Blocked: “Reproduce” failed: two tests still fail', node: 'plan:run-2', review: false, after: ['reproduce'], provider: 'claude', safety: 'auto', actions: ['skip'] },
    { id: 'review', title: 'Review', index: 2, state: 'waiting', reason: 'Waiting for “Fix”', node: 'plan:run-3', review: true, after: ['fix'], provider: 'claude', safety: 'auto', actions: ['skip'] },
  ],
};
let push: ((s: WorkflowState) => void) | null = null;
const calls: WorkflowRequest[] = [];
const workflows = vi.fn(async (req: WorkflowRequest) => {
  calls.push(req);
  if (req.op === 'projects') return { op: 'projects', projects: [{ folder: FOLDER, name: 'garden-sim', count: 0 }] };
  if (req.op === 'list') return { op: 'list', project: { folder: FOLDER, kind: 'app', dir: '/x', refused: [], workflows: BUILTIN_WORKFLOWS.map((w): WorkflowView => ({ ...w, source: 'builtin', file: null })) } };
  if (req.op === 'start') return { op: 'start', run };
  if (req.op === 'save') return { op: 'save', workflow: { ...req.workflow, id: req.id ?? 'new', source: 'override', file: null } };
  return { op: 'run', run };
});

let StepRow: typeof import('./StepRow.tsx');
let Settings: typeof import('./WorkflowsSettings.tsx');
beforeAll(async () => {
  (window as { canvas?: Partial<CanvasBridge> }).canvas = {
    workflows: workflows as unknown as CanvasBridge['workflows'],
    onWorkflows: (cb) => { push = cb; cb({ runs: [run] }); return () => { push = null; }; },
  };
  StepRow = await import('./StepRow.tsx');
  Settings = await import('./WorkflowsSettings.tsx');
});

let host: HTMLElement | null = null;
let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); host = root = null; calls.length = 0; });

async function mount(el: ReturnType<typeof createElement>) {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => { root!.render(el); });
  await act(async () => {});
  return host;
}

describe('the row on a step’s card', () => {
  it('says the run, the step’s place and state, why it failed, and offers Retry step, Skip step and Stop run', async () => {
    const outer = vi.fn();
    const el = await mount(createElement('div', { onClick: outer }, createElement(StepRow.WorkflowStepRow, { cardId: 's1' })));
    const row = el.querySelector('[data-testid="card-workflow"]')!;
    expect(row.getAttribute('data-state')).toBe('failed');
    expect(row.querySelector('.wf-name')!.textContent).toBe('Fix a bug');
    expect(row.querySelector('.wf-step')!.textContent).toBe('Step 1 of 3');
    expect(row.querySelectorAll('.wf-dot')).toHaveLength(3);
    expect(row.querySelector('.wf-dot.is-current.is-bad')).not.toBeNull();
    expect(row.querySelector('.wf-why')!.textContent).toBe('Failed: two tests still fail');
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Retry step', 'Skip step', 'Stop run']);
    await act(async () => { (row.querySelector('button') as HTMLButtonElement).click(); });
    expect(calls).toEqual([{ op: 'retry', run: 'wf-1', step: 'reproduce' }]);
    // The card under the row does not open its chat for a press on the row's buttons.
    expect(outer).not.toHaveBeenCalled();
  });

  it('a planned step’s card shows its place quietly, and nothing for a card that is no step', async () => {
    const el = await mount(createElement('div', null,
      createElement(StepRow.WorkflowStepRow, { cardId: 'plan:run-3' }),
      createElement(StepRow.WorkflowStepRow, { cardId: 'someone-else' })));
    expect(el.querySelectorAll('[data-testid="card-workflow"]')).toHaveLength(1);
    expect(el.querySelector('.wf-why')).toBeNull();
    expect([...el.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Skip step', 'Stop run']);
  });

  it('follows the pushed state', async () => {
    const el = await mount(createElement(StepRow.WorkflowStepRow, { cardId: 's1' }));
    await act(async () => { push?.({ runs: [{ ...run, status: 'running', steps: [{ ...run.steps[0]!, state: 'working', reason: 'Working', actions: [] }, ...run.steps.slice(1)] }] }); });
    expect(el.querySelector('[data-testid="card-workflow"]')!.getAttribute('data-state')).toBe('working');
    expect(el.querySelectorAll('button')).toHaveLength(0);
  });
});

describe('Settings → Workflows', () => {
  it('lists each workflow as its chain of steps, side-by-side steps joined', async () => {
    expect(Settings.chainLine(BUILTIN_WORKFLOWS[1]!.steps)).toBe('Read the code + Read the history → Write the report');
    const el = await mount(createElement(Settings.WorkflowsSettings));
    const names = [...el.querySelectorAll('[data-workflow] .kb-title')].map((n) => n.textContent);
    expect(names).toEqual(['Fix a bug', 'Investigate and report']);
    expect(el.querySelector('[data-workflow="fix-a-bug"] .kb-meta')!.textContent).toBe('Reproduce → Fix → Review');
    // The run in this project, with its failed step's buttons.
    expect(el.querySelector('[data-run="wf-1"] [data-step="reproduce"]')!.textContent).toContain('Retry step');
    // Stop run once for the run, not on every step.
    expect([...el.querySelectorAll('[data-run="wf-1"] button')].filter((b) => b.textContent === 'Stop run')).toHaveLength(1);
  });

  it('starts a run for a task as the owner', async () => {
    const el = await mount(createElement(Settings.WorkflowsSettings));
    await act(async () => { (el.querySelector('[data-workflow="investigate-and-report"] .kb-row-btn') as HTMLButtonElement).click(); });
    const area = el.querySelector('form.wf-run textarea') as HTMLTextAreaElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      set.call(area, 'Why is startup slow?');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { (el.querySelector('form.wf-run button[type="submit"]') as HTMLButtonElement).click(); });
    expect(calls.find((c) => c.op === 'start')).toEqual({ op: 'start', folder: FOLDER, id: 'investigate-and-report', task: 'Why is startup slow?' });
    expect(el.querySelector('[role="status"]')!.textContent).toMatch(/^Started “Fix a bug”: 3 linked cards/);
  });

  it('edits a step and checks the draft as it is typed: Save waits until it is valid', async () => {
    const el = await mount(createElement(Settings.WorkflowsSettings));
    await act(async () => { (el.querySelector('[data-workflow="fix-a-bug"] .kb-row-btn') as HTMLButtonElement).click(); });
    await act(async () => { ([...el.querySelectorAll('button')].find((b) => b.textContent === 'Edit') as HTMLButtonElement).click(); });
    const form = el.querySelector('form.wf-editor')!;
    expect(form.querySelectorAll('fieldset.wf-step-edit')).toHaveLength(3);
    const prompt = form.querySelector('textarea[aria-label="Fix prompt"]') as HTMLTextAreaElement;
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => { set.call(prompt, 'Run npm run update-app -- --allow-pending'); prompt.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(form.querySelector('.wf-problems')!.textContent).toMatch(/--allow-pending/);
    expect((form.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { set.call(prompt, 'Fix it: {{task}}'); prompt.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(form.querySelector('.wf-problems')).toBeNull();
    // Turbo is not on offer.
    for (const picker of form.querySelectorAll('[role="combobox"][aria-label="Safety"]')) {
      expect(dropdownOptions(picker).map(row => row.value)).toEqual(['auto', 'strict']);
    }
    await act(async () => { (form.querySelector('button[type="submit"]') as HTMLButtonElement).click(); });
    const save = calls.find((c) => c.op === 'save') as Extract<WorkflowRequest, { op: 'save' }>;
    expect(save).toMatchObject({ op: 'save', folder: FOLDER, id: 'fix-a-bug' });
    expect(save.workflow.steps[1]!.prompt).toBe('Fix it: {{task}}');
  });
});
