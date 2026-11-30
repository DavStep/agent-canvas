import { describe, expect, it } from 'vitest';
import {
  fillPrompt, findWorkflow, formatWorkflow, parseWorkflowText, problemLine, stepFooter, stepResult, validateWorkflow, withoutResult,
  type FillContext, type WorkflowDraft, type WorkflowStep,
} from './workflows.ts';
import { BUILTIN_WORKFLOWS, FIX_A_BUG, INVESTIGATE_AND_REPORT, SHIP_A_UI_CHANGE } from '../server/workflows/defaults.ts';

const step = (patch: Partial<WorkflowStep> & { id: string }): WorkflowStep => ({
  title: patch.id, prompt: `Do ${patch.id}: {{task}}`, provider: 'claude', model: null, effort: null, safety: 'auto',
  after: [], review: false, done: '', ...patch,
});
const draft = (steps: WorkflowStep[], patch: Partial<WorkflowDraft> = {}): WorkflowDraft => ({ name: 'Flow', description: '', steps, ...patch });
const messages = (d: WorkflowDraft): string[] => validateWorkflow(d).map((p) => p.message);

describe('the workflow file', () => {
  it('reads a step’s settings under its heading and the prompt below them', () => {
    const { draft: d, problems } = parseWorkflowText(FIX_A_BUG);
    expect(problems).toEqual([]);
    expect(d.name).toBe('Fix a bug');
    expect(d.steps.map((s) => s.id)).toEqual(['reproduce', 'fix', 'review']);
    expect(d.steps[1]).toMatchObject({ title: 'Fix', provider: 'claude', effort: 'high', safety: 'auto', after: ['reproduce'], review: false });
    expect(d.steps[2]!.review).toBe(true);
    expect(d.steps[0]!.prompt.startsWith('Reproduce this bug: {{task}}')).toBe(true);
    expect(d.steps[0]!.done).toMatch(/failing test/);
  });

  it('waits for the step above when `after` is left out, and for nothing with `after: none`', () => {
    const { draft: d } = parseWorkflowText('---\nname: A\n---\n\n## One\nprovider: codex\n\nFirst.\n\n## Two\n\nSecond.\n\n## Three\nafter: none\n\nThird.\n');
    expect(d.steps.map((s) => [s.id, s.after, s.provider])).toEqual([['one', [], 'codex'], ['two', ['one'], 'claude'], ['three', [], 'claude']]);
    expect(d.steps[1]!.prompt).toBe('Second.');
  });

  it('keeps code fences whole: a “## ” inside one is prompt, not a new step', () => {
    const text = '---\nname: A\n---\n\n## One\n\nRun this:\n```\n## not a step\n```\n';
    const { draft: d } = parseWorkflowText(text);
    expect(d.steps).toHaveLength(1);
    expect(d.steps[0]!.prompt).toContain('## not a step');
    expect(validateWorkflow(d)).toEqual([]);
  });

  it('round-trips every shipped workflow through the formatter', () => {
    for (const text of [FIX_A_BUG, INVESTIGATE_AND_REPORT, SHIP_A_UI_CHANGE]) {
      const first = parseWorkflowText(text).draft;
      const again = parseWorkflowText(formatWorkflow(first));
      expect(again.problems).toEqual([]);
      expect(again.draft).toEqual(first);
    }
  });

  it('says what is wrong with front matter it cannot use', () => {
    expect(parseWorkflowText('no front matter').problems[0]!.message).toMatch(/front matter/);
    expect(parseWorkflowText('---\nname: A\nrun: rm -rf /\n---\n## One\n\nx').problems[0]!.message).toMatch(/not a workflow setting/);
  });
});

describe('validateWorkflow', () => {
  it('accepts every shipped workflow', () => {
    for (const w of BUILTIN_WORKFLOWS) expect(validateWorkflow(w)).toEqual([]);
    expect(validateWorkflow(parseWorkflowText(SHIP_A_UI_CHANGE).draft)).toEqual([]);
  });

  it('never lets a template ask for Turbo', () => {
    expect(messages(draft([step({ id: 'a', safety: 'turbo' as never })]))).toEqual([expect.stringMatching(/Turbo is never part of a workflow/)]);
    const { draft: d } = parseWorkflowText('---\nname: A\n---\n## One\nsafety: turbo\n\nGo.');
    expect(validateWorkflow(d)[0]!.message).toMatch(/Turbo/);
  });

  it('refuses the install overrides AGENTS.md forbids, and a force-push', () => {
    expect(messages(draft([step({ id: 'a', prompt: 'npm run update-app -- --allow-pending' })]))[0]).toMatch(/--allow-pending/);
    expect(messages(draft([step({ id: 'a', prompt: 'Run npm run install-app --allow-unmerged' })]))[0]).toMatch(/--allow-unmerged/);
    expect(messages(draft([step({ id: 'a', prompt: 'git push --force origin main' })]))[0]).toMatch(/force-push/);
    expect(messages(draft([step({ id: 'a', prompt: 'git push -f' })]))[0]).toMatch(/force-push/);
    expect(messages(draft([step({ id: 'a', prompt: 'Never force-push. Push main and the tag.' })]))).toEqual([]);
  });

  it('lets a step wait only for steps above it, so a run reads left to right and never loops', () => {
    expect(messages(draft([step({ id: 'a', after: ['b'] }), step({ id: 'b' })]))).toEqual([expect.stringMatching(/comes later/)]);
    expect(messages(draft([step({ id: 'a', after: ['a'] })]))).toEqual([expect.stringMatching(/itself/)]);
    expect(messages(draft([step({ id: 'a', after: ['zzz'] })]))).toEqual([expect.stringMatching(/no step “zzz”/)]);
    expect(messages(draft([step({ id: 'a' }), step({ id: 'a' })]))).toEqual([expect.stringMatching(/Two steps have the id/)]);
  });

  it('checks placeholders: known names, and an answer only from a step it waits for', () => {
    expect(messages(draft([step({ id: 'a', prompt: '{{secret}}' })]))[0]).toMatch(/not a placeholder/);
    const d = draft([step({ id: 'a' }), step({ id: 'b' }), step({ id: 'c', after: ['b'], prompt: '{{steps.a.answer}}' })]);
    expect(messages(d)[0]).toMatch(/does not wait for/);
    // Through another step counts: c waits for b, which waits for a.
    const chained = draft([step({ id: 'a' }), step({ id: 'b', after: ['a'] }), step({ id: 'c', after: ['b'], prompt: '{{steps.a.answer}} {{previous}}' })]);
    expect(validateWorkflow(chained)).toEqual([]);
  });

  it('needs a name, steps, titles and prompts, and a known provider', () => {
    const out = validateWorkflow({ name: ' ', description: '', steps: [] });
    expect(out.map((p) => p.field)).toEqual(['name', 'steps']);
    const bad = validateWorkflow(draft([step({ id: 'a', title: '', prompt: '', provider: 'gpt' })]));
    expect(bad.map((p) => p.field)).toEqual(['title', 'prompt', 'provider']);
    expect(validateWorkflow(draft([step({ id: 'a', provider: 'acp:gemini' })]))).toEqual([]);
    expect(problemLine(draft([step({ id: 'a', title: 'Fix' })]), { step: 0, message: 'x' })).toBe('Step 1 (Fix): x');
  });

  it('refuses a prompt line that would start a new step', () => {
    expect(messages(draft([step({ id: 'a', prompt: 'Intro\n## Oops\nmore' })]))[0]).toMatch(/starts a new step/);
  });
});

describe('prompts', () => {
  const ctx = (patch: Partial<FillContext> = {}): FillContext => ({
    task: 'Fix the login', workflow: 'Fix a bug', folder: '/work/app', step: 'Fix',
    answers: { reproduce: 'The test in login.test.ts fails.' }, titles: { reproduce: 'Reproduce', fix: 'Fix' },
    skipped: new Set(), after: ['reproduce'], ...patch,
  });

  it('fills the task, the previous steps’ answers and the names', () => {
    const text = fillPrompt('{{task}} in {{folder}} ({{workflow}} · {{step}})\n\n{{previous}}\n\n{{ steps.reproduce.answer }}', ctx());
    expect(text).toBe('Fix the login in /work/app (Fix a bug · Fix)\n\nResult of “Reproduce”:\nThe test in login.test.ts fails.\n\nThe test in login.test.ts fails.');
  });

  it('fills in one pass: placeholders inside the task or an answer stay as written', () => {
    expect(fillPrompt('{{task}}', ctx({ task: 'Say {{previous}} literally' }))).toBe('Say {{previous}} literally');
    expect(fillPrompt('{{previous}}', ctx({ answers: { reproduce: 'it said {{task}}' } }))).toContain('it said {{task}}');
  });

  it('says when a step was skipped or gave no answer', () => {
    expect(fillPrompt('{{previous}}', ctx({ skipped: new Set(['reproduce']) }))).toContain('“Reproduce” was skipped');
    expect(fillPrompt('{{previous}}', ctx({ answers: {} }))).toContain('“Reproduce” gave no answer');
  });

  it('reads a step’s own verdict from its last lines', () => {
    expect(stepResult('All good.\n\nStep result: done')).toEqual({ ok: true });
    expect(stepResult('Tried.\n**Step result:** failed: 2 tests still fail')).toEqual({ ok: false, reason: '2 tests still fail' });
    expect(stepResult('Step result: failed')).toEqual({ ok: false, reason: 'it said it could not get it done' });
    expect(stepResult('No verdict here.')).toBeNull();
    expect(stepResult(null)).toBeNull();
    expect(withoutResult('Answer.\nStep result: done')).toBe('Answer.');
  });

  it('tells each step where it stands and what done means', () => {
    const f = stepFooter({ workflow: 'Fix a bug', index: 1, total: 3, title: 'Fix', done: 'Tests pass.' });
    expect(f).toContain('step 2 of 3 (“Fix”) of the workflow “Fix a bug”');
    expect(f).toContain('Done when: Tests pass.');
    expect(f).toContain('Step result: done');
  });

  it('finds a workflow by id or name', () => {
    expect(findWorkflow(BUILTIN_WORKFLOWS, 'fix-a-bug')?.name).toBe('Fix a bug');
    expect(findWorkflow(BUILTIN_WORKFLOWS, 'investigate AND report')?.id).toBe('investigate-and-report');
    expect(findWorkflow(BUILTIN_WORKFLOWS, 'nope')).toBeUndefined();
  });
});
