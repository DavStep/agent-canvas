// Workflows as the rest of the app uses them: Settings → Workflows (api.ts), the agents' tools
// (tools.ts) and schedules (server/schedule) all start a run here, so every start reads the
// project's templates the same way, gets the same project-knowledge block, and goes through the
// same runner (runner.ts) onto the same queue.
import type { RunBy } from '../../shared/runs.ts';
import { findWorkflow, type StepSafety, type WorkflowRunView, type WorkflowView } from '../../shared/workflows.ts';
import { withKnowledge, type KnowledgeHook } from '../knowledge/hook.ts';
import { WorkflowRunError, type WorkflowRunner } from './runner.ts';
import type { WorkflowStore } from './store.ts';

export interface StartWorkflow {
  operation?: import('../../shared/operations.ts').OperationRef;
  folder: string;
  /** A workflow's id or name. */
  workflow: string;
  task: string;
  by: RunBy;
  safety?: StepSafety;
  after?: string[];
}

/** What the agents' tools and the schedules need. */
export interface WorkflowsApi {
  list(folder: string): Promise<WorkflowView[]>;
  start(req: StartWorkflow): Promise<WorkflowRunView>;
  runs(): WorkflowRunView[];
}

export class Workflows implements WorkflowsApi {
  constructor(private readonly deps: { store: WorkflowStore; runner: WorkflowRunner; knowledge?(): KnowledgeHook | undefined }) {}

  list(folder: string): Promise<WorkflowView[]> { return this.deps.store.list(folder); }

  runs(): WorkflowRunView[] { return this.deps.runner.views(); }

  async start(req: StartWorkflow): Promise<WorkflowRunView> {
    const list = await this.deps.store.list(req.folder);
    const workflow = findWorkflow(list, req.workflow);
    if (!workflow) {
      throw new WorkflowRunError(`No workflow “${req.workflow}” in this project. There are: ${list.map((w) => `“${w.name}” (${w.id})`).join(', ') || 'none'}.`);
    }
    const task = req.task.trim();
    // The project's lessons, picked for the task, go to every step as background notes.
    const brief = await withKnowledge(this.deps.knowledge?.(), req.folder, task, 'worker');
    const block = brief.text.length > task.length ? brief.text.slice(task.length).trim() : '';
    return this.deps.runner.start({
      workflow, operation: req.operation, folder: req.folder, task, by: req.by,
      ...(req.safety ? { safety: req.safety } : {}),
      ...(req.after?.length ? { after: req.after } : {}),
      ...(block ? { knowledge: { block, briefId: brief.briefId } } : {}),
    });
  }
}
