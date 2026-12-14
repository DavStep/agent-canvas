// Reusable workflows in the app (docs/workflows.md): the file store over each project's folder, the
// runner over the run queue, the service the agents' tools and schedules start runs through, and
// the page's two bridge methods (`workflows(request)` for Settings → Workflows and the board's step
// actions, `onWorkflows` for the runs). main.ts creates it once the run queue is loaded, and wires
// the scheduler's compose hook and the pokes. The demo keeps its templates and runs in its own
// profile, with this repository's "Ship a UI change" seeded into its garden-sim project.
import fs from 'node:fs/promises';
import { submissionKey } from '../shared/operations.ts';
import type { ChatState } from '../shared/chat.ts';
import path from 'node:path';
import type { RunView } from '../shared/runs.ts';
import type { SessionView } from '../shared/types.ts';
import type { WorkflowReply, WorkflowState } from '../shared/workflows.ts';
import { ownerWords, projectOf } from '../server/knowledge/where.ts';
import type { KnowledgeHook } from '../server/knowledge/hook.ts';
import type { RunStore } from '../server/runs/store.ts';
import { handleWorkflows } from '../server/workflows/api.ts';
import { BUILTIN_WORKFLOWS, PROJECT_WORKFLOWS } from '../server/workflows/defaults.ts';
import { WorkflowRunner } from '../server/workflows/runner.ts';
import { Workflows } from '../server/workflows/service.ts';
import { WorkflowStore } from '../server/workflows/store.ts';

/** The demo project whose workflows Settings shows first. */
export const DEMO_WORKFLOWS_FOLDER = '/Users/demo/Documents/garden-sim';

/** Workflow attempts mark their prompt. A Codex takeover uses its native client message id. */
export function activeWorkflowAttempt(state: ChatState, attempt: string): boolean {
  if (state.turn !== 'running' || state.owner === 'elsewhere') return false;
  const prompt = state.items.findLast(i => i.kind === 'user' && !i.queued && !i.questionAnswers);
  return prompt?.kind === 'user' && (prompt.id === attempt || submissionKey(prompt.text) === attempt);
}

export interface WorkflowsMain {
  runner: WorkflowRunner;
  service: Workflows;
  handle(value: unknown): Promise<WorkflowReply>;
  state(): WorkflowState;
  stop(): Promise<void>;
}

export async function createWorkflowsMain(opts: {
  demo: boolean;
  /** `<data>/workflows`, or the demo profile's. */
  dataDir: string;
  /** `<data>/workflow-runs.json`; null in the demo. */
  runsFile: string | null;
  queue: RunStore;
  views(): readonly RunView[];
  sessions(): readonly SessionView[];
  agent?(): SessionView | null;
  stopTurn(id: string, attempt: string): Promise<void>;
  knowledge(): KnowledgeHook | undefined;
  /** Folders the canvas knows as projects: orchestrators' and folder zones'. */
  folders(): string[];
  publish(state: WorkflowState): void;
}): Promise<WorkflowsMain> {
  const personal: string[] = [];
  if (!opts.demo) void ownerWords().then((w) => personal.push(...w), () => {});
  const roots = new Map<string, Promise<{ root: string; repo: boolean }>>();
  const store = new WorkflowStore({
    dataDir: opts.dataDir,
    builtins: BUILTIN_WORKFLOWS,
    personal: () => personal,
    // The demo's folders are invented: each keeps its workflows in app data.
    project: opts.demo ? async (f) => ({ root: path.resolve(f), repo: false }) : (f) => {
      let p = roots.get(f);
      if (!p) { p = projectOf(f); roots.set(f, p); setTimeout(() => roots.delete(f), 60_000).unref(); }
      return p;
    },
  });
  if (opts.demo) await seedDemo(store);
  let publish = (): void => {};
  const runner = await WorkflowRunner.load({
    file: opts.runsFile, queue: opts.queue, views: opts.views, sessions: opts.sessions, agent: opts.agent, stopTurn: opts.stopTurn,
    attachBrief: (briefId, sessionId) => { void opts.knowledge()?.store.attach(briefId, sessionId).catch(() => {}); },
    changed: () => publish(),
  });
  const service = new Workflows({ store, runner, knowledge: opts.knowledge });
  const state = (): WorkflowState => ({ runs: runner.views() });
  publish = () => opts.publish(state());
  const projects = async (): Promise<string[]> => {
    const out = new Set(opts.folders().filter((f) => path.isAbsolute(f)));
    for (const f of await store.appProjects()) out.add(f);
    if (opts.demo) out.add(DEMO_WORKFLOWS_FOLDER);
    return [...out];
  };
  return {
    runner, service, state,
    handle: (value) => handleWorkflows(value, { store, runner, workflows: service, projects }),
    stop: async () => { runner.dispose(); await runner.flush(); },
  };
}

async function seedDemo(store: WorkflowStore): Promise<void> {
  const info = await store.info(DEMO_WORKFLOWS_FOLDER);
  for (const w of PROJECT_WORKFLOWS) {
    const file = path.join(info.dir, `${w.id}.md`);
    if (await fs.stat(file).then(() => true, () => false)) continue;
    await fs.mkdir(info.dir, { recursive: true });
    await fs.writeFile(path.join(info.dir, 'folder.txt'), info.folder);
    await fs.writeFile(file, w.text);
  }
}
