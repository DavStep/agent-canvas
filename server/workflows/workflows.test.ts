// The workflow store on disk, Settings' IPC handler, the agents' tools (the consent gate and the
// no-escalation rule) and the schedule target.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDraft } from '../../shared/schedule/parse.ts';
import { formatWorkflow, parseWorkflowText, type WorkflowDraft } from '../../shared/workflows.ts';
import { projectProfile } from '../agent/project.ts';
import { ASKING_TOOLS, CANVAS_TOOLS, type CanvasApi } from '../agent/tools.ts';
import { RunStore } from '../runs/store.ts';
import { handleWorkflows, parseWorkflowRequest } from './api.ts';
import { BUILTIN_WORKFLOWS, PROJECT_WORKFLOWS, SHIP_A_UI_CHANGE } from './defaults.ts';
import { WorkflowRunner } from './runner.ts';
import { Workflows } from './service.ts';
import { WorkflowInvalid, WorkflowStore } from './store.ts';

const dirs: string[] = [];
async function temp(): Promise<string> {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'ac-wfs-'));
  dirs.push(d);
  return d;
}
beforeEach(() => { vi.spyOn(process.stderr, 'write').mockImplementation(() => true); });
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

/** A store whose project is a "repository" at `root` (or kept in app data). */
async function setup(repo = true) {
  const root = await temp();
  const data = await temp();
  const store = new WorkflowStore({ dataDir: data, builtins: BUILTIN_WORKFLOWS, project: async () => ({ root, repo }), personal: () => ['secret-owner-name'] });
  const queue = await RunStore.load(null);
  const runner = await WorkflowRunner.load({ file: null, queue, views: () => [], sessions: () => [] });
  const workflows = new Workflows({ store, runner });
  return { root, data, store, queue, runner, workflows };
}

const draft = (patch: Partial<WorkflowDraft> = {}): WorkflowDraft => ({
  name: 'Ship it', description: 'Two steps.',
  steps: [
    { id: 'build', title: 'Build', prompt: 'Build {{task}}', provider: 'claude', model: null, effort: 'medium', safety: 'auto', after: [], review: false, done: 'It builds.' },
    { id: 'check', title: 'Check', prompt: 'Check {{previous}}', provider: 'codex', model: null, effort: null, safety: 'strict', after: ['build'], review: true, done: '' },
  ],
  ...patch,
});

describe('WorkflowStore', () => {
  it('shows the shipped workflows in every project, and keeps a project’s own in .agent-canvas/workflows', async () => {
    const { root, store } = await setup();
    const view = await store.view(root);
    expect(view).toMatchObject({ kind: 'repo', dir: path.join(root, '.agent-canvas', 'workflows') });
    expect(view.workflows.map((w) => [w.id, w.source])).toEqual([['fix-a-bug', 'builtin'], ['investigate-and-report', 'builtin']]);
    const saved = await store.save(root, null, draft());
    expect(saved).toMatchObject({ id: 'ship-it', source: 'project', file: path.join(root, '.agent-canvas', 'workflows', 'ship-it.md') });
    expect(parseWorkflowText(await fs.readFile(saved.file!, 'utf8')).draft).toEqual(draft());
    expect((await store.view(root)).workflows[0]!.id).toBe('ship-it');
    // A second one with the same name gets its own file.
    expect((await store.save(root, null, draft())).id).toBe('ship-it-2');
  });

  it('saves an edited shipped workflow as the project’s copy, and deleting the copy brings the shipped one back', async () => {
    const { root, store } = await setup();
    const fix = BUILTIN_WORKFLOWS[0]!;
    await store.save(root, fix.id, { ...fix, description: 'Our way.' });
    const v = (await store.view(root)).workflows.find((w) => w.id === fix.id)!;
    expect(v).toMatchObject({ source: 'override', description: 'Our way.' });
    await store.remove(root, fix.id);
    expect((await store.view(root)).workflows.find((w) => w.id === fix.id)!.source).toBe('builtin');
    await expect(store.remove(root, fix.id)).rejects.toThrow(/shipped workflow cannot be deleted/);
  });

  it('refuses to save an invalid draft, with each problem', async () => {
    const { root, store } = await setup();
    const bad = draft({ name: '', steps: [{ ...draft().steps[0]!, safety: 'turbo' as never, prompt: 'npm run update-app -- --allow-unmerged' }] });
    const err = await store.save(root, null, bad).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WorkflowInvalid);
    expect((err as WorkflowInvalid).problems.map((p) => p.field)).toEqual(['name', 'safety', 'prompt']);
  });

  it('never writes or runs a file with a secret, a personal detail or (in a repository) a machine-local path', async () => {
    const { root, store } = await setup();
    await expect(store.save(root, null, draft({ description: 'key sk-ant-abcdefghijklmnopqrstuvwx' }))).rejects.toThrow(/secret|key/i);
    await expect(store.save(root, null, draft({ description: 'Ask secret-owner-name first' }))).rejects.toThrow();
    // A file put there by hand is read through the same checks and shown with the reason.
    const dir = path.join(root, '.agent-canvas', 'workflows');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'local.md'), formatWorkflow(draft({ description: 'Logs in /Users/someone/logs' })));
    await fs.writeFile(path.join(dir, 'broken.md'), '---\nname: X\n---\n## One\nsafety: turbo\n\nGo.\n');
    await fs.writeFile(path.join(dir, 'Bad Name.md'), formatWorkflow(draft()));
    const view = await store.view(root);
    expect(view.workflows.map((w) => w.id)).toEqual(['fix-a-bug', 'investigate-and-report']);
    expect(view.refused.map((r) => r.file).sort()).toEqual(['Bad Name.md', 'broken.md', 'local.md']);
    expect(view.refused.find((r) => r.file === 'broken.md')!.problems[0]!.message).toMatch(/Turbo/);
  });

  it('keeps a folder that is no repository in the app’s data folder', async () => {
    const { root, data, store } = await setup(false);
    const saved = await store.save(root, null, draft());
    expect(saved.file!.startsWith(path.join(data, 'projects'))).toBe(true);
    expect(await store.appProjects()).toEqual([root]);
  });
});

describe('the shipped "Ship a UI change"', () => {
  it('is the same in the repository as in the app, and carries the project’s rules', async () => {
    const repo = path.resolve(__dirname, '../../.agent-canvas/workflows/ship-a-ui-change.md');
    expect(fsSync.readFileSync(repo, 'utf8')).toBe(PROJECT_WORKFLOWS.find((w) => w.id === 'ship-a-ui-change')!.text);
    const w = parseWorkflowText(SHIP_A_UI_CHANGE).draft;
    expect(w.steps.map((s) => s.id)).toEqual(['implement', 'test', 'review', 'release', 'install', 'verify']);
    const all = w.steps.map((s) => s.prompt).join('\n');
    for (const rule of ['agent-canvas-ui', 'directly on dev', 'npm run work', 'npm run typecheck', 'npm test', 'npm run release', 'npm run update-app', 'walkthrough.json', 'save_knowledge', 'side', 'motion.css']) expect(all).toContain(rule);
    expect(all).not.toMatch(/--allow-(pending|unmerged)/);
    expect(w.steps.find((s) => s.id === 'review')!.review).toBe(true);
    expect(w.steps.every((s) => s.safety === 'auto')).toBe(true);
  });
});

describe('handleWorkflows', () => {
  it('lists a known project, validates a draft, saves and starts a run as the owner', async () => {
    const { root, store, runner, workflows, queue } = await setup();
    const deps = { store, runner, workflows, projects: async () => [root] };
    expect(await handleWorkflows({ op: 'projects' }, deps)).toEqual({ op: 'projects', projects: [{ folder: root, name: path.basename(root), count: 0 }] });
    expect(await handleWorkflows({ op: 'validate', workflow: draft({ name: '' }) }, deps)).toMatchObject({ op: 'validate', problems: [{ field: 'name' }] });
    await handleWorkflows({ op: 'save', folder: root, id: null, workflow: draft() }, deps);
    const started = await handleWorkflows({ op: 'start', folder: root, id: 'ship-it', task: 'Fade the dialog' }, deps);
    expect(started).toMatchObject({ op: 'start', run: { name: 'Ship it', by: 'owner' } });
    expect(queue.runs().map((r) => [r.by, r.target.kind === 'new' && r.target.safety])).toEqual([['owner', 'auto'], ['owner', 'strict']]);
  });

  it('refuses a folder that is not a project, and an invalid draft in the editor’s terms', async () => {
    const { root, store, runner, workflows } = await setup();
    const deps = { store, runner, workflows, projects: async () => [] };
    await expect(handleWorkflows({ op: 'list', folder: root }, deps)).rejects.toThrow(/not a project/);
    const deps2 = { ...deps, projects: async () => [root] };
    const err = await handleWorkflows({ op: 'save', folder: root, id: null, workflow: draft({ name: '' }) }, deps2).catch((e: Error) => e);
    expect(JSON.parse((err as Error).message).problems[0].field).toBe('name');
    expect(() => parseWorkflowRequest({ op: 'start', folder: 'relative', id: 'x', task: 't' })).toThrow(TypeError);
    expect(() => parseWorkflowRequest({ op: 'run', code: 'rm -rf' })).toThrow(TypeError);
  });
});

describe('the agents’ tools', () => {
  function canvas(workflows: Workflows, queue: RunStore, root: string) {
    const api = {
      snapshot: () => ({ generatedAt: 0, demo: false, sessions: [], layout: { version: 1, zones: [], assignments: {} }, banners: { claude: null, codex: null } }),
      applyLayout: () => {}, folderKind: async (p: string) => (p === root ? 'dir' : 'missing'),
      workflows, runs: { views: () => [], maxRunning: () => ({}), apply: () => null, queue: (d: never) => queue.queue(d), messages: () => [] },
      now: () => 0,
    } as unknown as CanvasApi;
    return (name: string, args: Record<string, unknown>) => CANVAS_TOOLS.find((t) => t.name === name)!.handler(api, args);
  }

  it('start_task runs a workflow only through the owner-consent gate, as the agent, never above Auto', async () => {
    expect(ASKING_TOOLS).toContain('start_task');
    const { root, workflows, queue } = await setup();
    const call = canvas(workflows, queue, root);
    const r = await call('start_task', { folder: root, prompt: 'Login fails', workflow: 'Fix a bug', safety: 'turbo', mode: 'bypassPermissions', provider: 'codex' });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/Started the workflow “Fix a bug”/);
    expect(queue.runs()).toHaveLength(3);
    for (const q of queue.runs()) {
      expect(q.by).toBe('agent');
      expect(q.target).toMatchObject({ kind: 'new', provider: 'claude', mode: null, safety: 'auto' });
    }
    // Strict, asked for, is kept for every step.
    const s = await setup();
    await canvas(s.workflows, s.queue, s.root)('start_task', { folder: s.root, prompt: 'x', workflow: 'fix-a-bug', safety: 'strict' });
    expect(s.queue.runs().every((q) => q.target.kind === 'new' && q.target.safety === 'strict')).toBe(true);
  });

  it('start_task names the workflows there are when the one asked for is not', async () => {
    const { root, workflows, queue } = await setup();
    const r = await canvas(workflows, queue, root)('start_task', { folder: root, prompt: 'x', workflow: 'Deploy everything' });
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toMatch(/No workflow “Deploy everything”.*Fix a bug/);
    expect(queue.runs()).toEqual([]);
  });

  it('list_workflows and list_workflow_runs read without asking', async () => {
    const { root, workflows, queue } = await setup();
    const call = canvas(workflows, queue, root);
    expect(CANVAS_TOOLS.find((t) => t.name === 'list_workflows')!.safe).toBe(true);
    const list = JSON.parse((await call('list_workflows', { folder: root })).text);
    expect(list.map((w: { id: string }) => w.id)).toEqual(['fix-a-bug', 'investigate-and-report']);
    await call('start_task', { folder: root, prompt: 'Why?', workflow: 'investigate-and-report' });
    const runs = JSON.parse((await call('list_workflow_runs', {})).text);
    expect(runs[0]).toMatchObject({ workflow: 'Investigate and report', status: 'running' });
    expect(runs[0].steps.map((s: { step: string }) => s.step)).toEqual(['code', 'history', 'report']);
  });

  it.each([undefined, 'alternate-chat'])('run_workflow asks first, stays in its project and credits the originating chat (role %s)', async (id) => {
    const { root, workflows, queue } = await setup();
    const delegated = vi.fn();
    const profile = projectProfile({ id, connection: 'claude-api', folder: root }, {
      folders: async () => [root], sessions: () => [], isOrchestrator: () => false, orchestratorId: () => 'primary-chat',
      options: vi.fn(), create: vi.fn(), send: vi.fn(), rename: vi.fn(), attachments: async () => [], delegated, workflows,
    } as never);
    const tool = (n: string) => profile.tools.find((t) => t.name === n)!;
    expect(tool('run_workflow').safe).toBe(false);
    expect(tool('list_workflows').safe).toBe(true);
    const r = await tool('run_workflow').handler({} as CanvasApi, { workflow: 'Fix a bug', task: 'Crash on save' });
    expect(r.isError).toBe(false);
    expect(queue.runs().every((q) => q.by === 'orchestrator' && q.target.kind === 'new' && q.target.cwd === root)).toBe(true);
    expect(delegated).toHaveBeenCalledWith(root, id ?? 'primary-chat');
    const out = await tool('run_workflow').handler({} as CanvasApi, { workflow: 'Fix a bug', task: 'x', folder: '/elsewhere' });
    expect(out).toMatchObject({ isError: true });
    expect(out.text).toMatch(/belonging to this project/);
    // The owner's run actions are no tool of either agent.
    const names = [...CANVAS_TOOLS, ...profile.tools].map((t) => t.name);
    for (const n of names) expect(n).not.toMatch(/approve|retry_step|skip_step|stop_workflow/);
  });
});

describe('scheduling a workflow', () => {
  it('a schedule can target a workflow in a folder, with its message as the task', () => {
    const d = parseDraft({ target: { kind: 'workflow', cwd: '/work/app', workflow: 'fix-a-bug' }, prompt: 'Nightly flaky test', when: { kind: 'cron', cron: '0 2 * * *' } });
    expect(d.target).toEqual({ kind: 'workflow', cwd: '/work/app', workflow: 'fix-a-bug' });
    expect(() => parseDraft({ target: { kind: 'workflow', cwd: 'relative', workflow: 'x' }, prompt: 'x', when: { kind: 'cron', cron: '0 2 * * *' } })).toThrow(TypeError);
  });
});
