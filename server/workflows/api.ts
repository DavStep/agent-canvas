// Settings → Workflows' one IPC method (`workflows(request)`): checks what the page sent and runs it
// on the store or the runner. A project is named by folder, and only a folder the app knows as a
// project is accepted, so the page can never have a file written anywhere else. Runs started here
// are the owner's own click (by 'owner'); the owner's run actions (Retry step, Skip step,
// Continue, Stop run) come only through here, never from an agent's tool.
import path from 'node:path';
import { z } from 'zod';
import {
  MAX_DESCRIPTION, MAX_DONE, MAX_NAME, MAX_NOTES, MAX_STEP_PROMPT, MAX_STEP_TITLE, MAX_STEPS, MAX_TASK, validateWorkflow,
  type WorkflowReply, type WorkflowRequest,
} from '../../shared/workflows.ts';
import { WorkflowRunError, type WorkflowRunner } from './runner.ts';
import type { Workflows } from './service.ts';
import { tidy, WorkflowInvalid, type WorkflowStore } from './store.ts';

export interface WorkflowApiDeps {
  store: WorkflowStore;
  runner: WorkflowRunner;
  workflows: Workflows;
  /** The folders the app knows as projects (orchestrators, folder zones, app-data stores). */
  projects(): Promise<string[]>;
}

const folder = z.string().min(1).max(4096).refine((f) => path.isAbsolute(f), 'an absolute path');
const id = z.string().min(1).max(80);
const short = (max: number) => z.string().max(max * 2);
const step = z.object({
  id: z.string().max(80), title: short(MAX_STEP_TITLE), prompt: z.string().max(MAX_STEP_PROMPT * 2),
  provider: z.string().max(100), model: z.string().max(200).nullable(), effort: z.string().max(200).nullable(),
  // Anything but strict or auto is refused by the validator, in words.
  safety: z.string().max(20), after: z.array(z.string().max(80)).max(MAX_STEPS * 2), review: z.boolean(), done: short(MAX_DONE),
}).strict();
const draft = z.object({
  name: short(MAX_NAME), description: short(MAX_DESCRIPTION), notes: z.string().max(MAX_NOTES * 2).optional(),
  steps: z.array(step).max(MAX_STEPS * 2),
}).strict();
const REQUEST = z.discriminatedUnion('op', [
  z.object({ op: z.literal('projects') }).strict(),
  z.object({ op: z.literal('list'), folder }).strict(),
  z.object({ op: z.literal('validate'), workflow: draft }).strict(),
  z.object({ op: z.literal('save'), folder, id: id.nullable(), workflow: draft }).strict(),
  z.object({ op: z.literal('delete'), folder, id }).strict(),
  z.object({ op: z.literal('start'), folder, id, task: z.string().max(MAX_TASK), safety: z.enum(['strict', 'auto']).optional() }).strict(),
  z.object({ op: z.literal('approve'), run: id, step: id }).strict(),
  z.object({ op: z.literal('retry'), run: id, step: id }).strict(),
  z.object({ op: z.literal('skip'), run: id, step: id }).strict(),
  z.object({ op: z.literal('stop'), run: id }).strict(),
  z.object({ op: z.literal('dismiss'), run: id }).strict(),
]);

export function parseWorkflowRequest(value: unknown): WorkflowRequest {
  const r = REQUEST.safeParse(value);
  if (!r.success) throw new TypeError(`Not a workflow request: ${r.error.issues[0]?.message ?? 'bad shape'}`);
  return r.data as WorkflowRequest;
}

export async function handleWorkflows(value: unknown, deps: WorkflowApiDeps): Promise<WorkflowReply> {
  const req = parseWorkflowRequest(value);
  const { store, runner } = deps;
  try {
    switch (req.op) {
      case 'projects': {
        const seen = new Set<string>();
        const out: Extract<WorkflowReply, { op: 'projects' }>['projects'] = [];
        for (const f of await deps.projects()) {
          const view = await store.view(f).catch(() => null);
          if (view === null || seen.has(view.folder)) continue;
          seen.add(view.folder);
          out.push({ folder: view.folder, name: path.basename(view.folder) || view.folder, count: view.workflows.filter((w) => w.source !== 'builtin').length });
        }
        // Projects with their own workflows first, then by name.
        out.sort((a, b) => Number(b.count > 0) - Number(a.count > 0) || a.name.localeCompare(b.name));
        return { op: 'projects', projects: out };
      }
      case 'validate': return { op: 'validate', problems: validateWorkflow(tidy(req.workflow)) };
      case 'approve': case 'retry': case 'skip': return { op: 'run', run: runner.apply(req) };
      case 'stop': case 'dismiss': return { op: 'run', run: runner.apply(req) };
    }
    const root = await known(deps, req.folder);
    switch (req.op) {
      case 'list': return { op: 'list', project: await store.view(root) };
      case 'save': return { op: 'save', workflow: await store.save(root, req.id, req.workflow) };
      case 'delete': await store.remove(root, req.id); return { op: 'delete' };
      case 'start': return { op: 'start', run: await deps.workflows.start({ folder: req.folder, workflow: req.id, task: req.task, by: 'owner', ...(req.safety ? { safety: req.safety } : {}) }) };
    }
  } catch (err) {
    // A refusal reaches the page in its own words; a draft's problems as one line each.
    if (err instanceof WorkflowInvalid) throw new Error(JSON.stringify({ problems: err.problems }));
    if (err instanceof WorkflowRunError) throw new Error(err.message);
    throw err;
  }
}

/** The project root of a folder the app knows as a project; anything else is refused. */
async function known(deps: WorkflowApiDeps, f: string): Promise<string> {
  const roots = new Set<string>();
  for (const p of await deps.projects()) roots.add((await deps.store.info(p).catch(() => null))?.folder ?? '');
  const root = (await deps.store.info(f)).folder;
  if (!roots.has(root)) throw new Error('That folder is not a project on the canvas.');
  return root;
}
