// The agents' workflow tools (docs/workflows.md). The canvas agent runs a workflow with start_task's
// `workflow` argument (server/agent/tools.ts calls runWorkflow) and reads them with list_workflows
// and list_workflow_runs; a project orchestrator has run_workflow and the same two, for its own
// project. Starting a run is not `safe`: it goes through the same owner-consent gate as start_task
// and create_chat. Every step is queued as the agent's (by 'agent' or 'orchestrator'), so the
// safety desk starts it at most in Auto. The owner's run actions (Retry step, Skip step, Continue
// after a look, Stop run) are not tools: an agent never answers a step that waits for the owner.
import path from 'node:path';
import { z } from 'zod';
import type { RunBy } from '../../shared/runs.ts';
import { STEP_STATE_LABEL, type WorkflowRunView, type WorkflowView } from '../../shared/workflows.ts';
import type { CanvasTool, define as Define } from '../agent/tools.ts';
import type { WorkflowsApi } from './service.ts';

const ok = (text: string) => ({ text, isError: false });

export const workflowArg = z.string().trim().min(1).max(120).describe(
  'A workflow’s name or id from list_workflows (e.g. "Fix a bug", "investigate-and-report"). Its steps run as linked chats in the folder, left to right, each starting when the steps before it are done.');
export const workflowSafetyArg = z.enum(['strict', 'auto']).optional().describe(
  '"strict" runs every step in Strict (the owner reviews every action; sandboxed). Leave out for each step’s own level, at most Auto.');

/** A workflow as list_workflows reports it. */
function listed(w: WorkflowView) {
  return {
    id: w.id, name: w.name, description: w.description, source: w.source,
    steps: w.steps.map((s) => ({ id: s.id, title: s.title, after: s.after, ...(s.review ? { ownerLooks: true } : {}), provider: s.provider, safety: s.safety })),
  };
}

/** A run as list_workflow_runs reports it. */
export function runFacts(r: WorkflowRunView) {
  return {
    run: r.id, workflow: r.name, folder: r.folder, task: r.task, status: r.status, reason: r.reason, by: r.by,
    steps: r.steps.map((s) => ({ step: s.id, title: s.title, state: STEP_STATE_LABEL[s.state].toLowerCase(), reason: s.reason, ...(s.node ? { card: s.node } : {}) })),
  };
}

/** The answer to a start: what was queued and what the owner sees. */
export function startedText(r: WorkflowRunView): string {
  const first = r.steps.filter((s) => s.after.length === 0).map((s) => `“${s.title}”`).join(' and ');
  return `Started the workflow “${r.name}” as ${r.id} in ${r.folder}: ${r.steps.length} steps (${r.steps.map((s) => s.title).join(' → ')}), queued as linked chats that start by themselves; ${first} first. `
    + 'A failed or interrupted step stops the ones after it until the owner retries or skips it, and a step marked for the owner’s look waits for them. list_workflow_runs shows how it stands; do not poll it.';
}

function api(get: () => WorkflowsApi | undefined): WorkflowsApi {
  const w = get();
  if (!w) throw new Error('Workflows are not available here.');
  return w;
}

/** Starts a workflow as an agent: what start_task's `workflow` argument does. */
export async function runWorkflow(workflows: WorkflowsApi | undefined, req: { operation?: import('../../shared/operations.ts').OperationRef; folder: string; workflow: string; task: string; by: RunBy; safety?: 'strict' | 'auto'; after?: string[] }): Promise<string> {
  const run = await api(() => workflows).start(req);
  return startedText(run);
}

/** The canvas agent's: list_workflows and list_workflow_runs. `folderOf` resolves folder or zoneId. */
export function workflowTools(define: typeof Define, folderOf: (api: import('../agent/tools.ts').CanvasApi, args: { folder?: string; zoneId?: string }) => Promise<string>): CanvasTool[] {
  return [
    define({
      name: 'list_workflows',
      description: 'The reusable workflows a project can run (Settings → Workflows): each one’s id, name, description and steps (what each waits for, and which wait for the owner’s look). Give `folder` (an absolute path) or `zoneId`. Run one with start_task’s `workflow`.',
      shape: { folder: z.string().optional(), zoneId: z.string().optional() }, safe: true, readOnly: true,
      handler: async (a, args) => {
        const folder = await folderOf(a, args);
        return ok(JSON.stringify((await api(() => a.workflows).list(folder)).map(listed)));
      },
    }),
    define({
      name: 'list_workflow_runs',
      description: 'The workflow runs on the canvas and how each stands: its status (running, review: waiting for the owner’s look, blocked: a step failed or was interrupted, done, stopped), the reason, and each step’s state, reason and card id. Read-only.',
      shape: {}, safe: true, readOnly: true,
      handler: async (a) => ok(JSON.stringify(api(() => a.workflows).runs().map(runFacts))),
    }),
  ];
}

export interface ProjectWorkflowDeps {
  operation?(): import('../../shared/operations.ts').OperationRef | undefined;
  folder: string;
  workflows(): WorkflowsApi | undefined;
  inProject(cwd: string): Promise<boolean>;
  /** A worker or planned chat on the canvas, or a planned one (plan:<id>) still to start. */
  known(id: string): boolean;
  /** This orchestrator's turn assigned work. */
  delegated?(): void;
}

/** A project orchestrator's: run_workflow, list_workflows and list_workflow_runs, for its project. */
export function projectWorkflowTools(define: typeof Define, deps: ProjectWorkflowDeps): CanvasTool[] {
  const mine = (r: WorkflowRunView) => path.resolve(r.folder) === path.resolve(deps.folder) || r.folder.startsWith(`${path.resolve(deps.folder)}${path.sep}`);
  return [
    define({
      name: 'list_workflows',
      description: 'The reusable workflows this project can run (shipped ones and the project’s own, from .agent-canvas/workflows/): each one’s id, name, description and steps.',
      shape: {}, safe: true, readOnly: true,
      handler: async () => ok(JSON.stringify((await api(deps.workflows).list(deps.folder)).map(listed))),
    }),
    define({
      name: 'run_workflow',
      description: 'Runs a reusable workflow for a task: each step becomes a worker chat, linked so it starts by itself once the steps it waits for are done (also after an app relaunch, within the project’s max running). Use it when the owner names or requests the pipeline. For ordinary tasks keep routine verification with the same worker. A failed or interrupted step blocks what comes after it until the owner retries or skips it. The owner may be asked first.',
      shape: {
        workflow: workflowArg,
        task: z.string().trim().min(1).max(20_000).describe('What the run is for, complete in itself: every step gets it.'),
        folder: z.string().optional().describe('Absolute path of a checkout belonging to this project. Defaults to the primary folder.'),
        safety: workflowSafetyArg,
        after: z.array(z.string()).max(50).optional().describe('Chats (ids from project_chats, or plan:<id>) the whole run waits for before its first steps.'),
      },
      safe: false,
      handler: async (_, args) => {
        const operation = deps.operation?.();
        const cwd = args.folder ?? deps.folder;
        if (args.folder && !await deps.inProject(cwd)) throw new Error('Choose a checkout belonging to this project.');
        for (const id of args.after ?? []) if (!deps.known(id)) throw new Error(`No chat has the id ${id}. project_chats lists them.`);
        const text = await runWorkflow(deps.workflows(), { ...(operation && { operation }), folder: cwd, workflow: args.workflow, task: args.task, by: 'orchestrator', ...(args.safety ? { safety: args.safety } : {}), ...(args.after?.length ? { after: args.after } : {}) });
        deps.delegated?.();
        return ok(text);
      },
    }),
    define({
      name: 'list_workflow_runs',
      description: 'This project’s workflow runs and how each stands: status, reason, and each step’s state and chat. Read-only; do not poll it.',
      shape: {}, safe: true, readOnly: true,
      handler: async () => ok(JSON.stringify(api(deps.workflows).runs().filter(mine).map(runFacts))),
    }),
  ];
}
