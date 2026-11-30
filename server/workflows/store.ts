// A project's workflows on disk (docs/workflows.md). A project that is a git repository keeps them
// in the repository, at `.agent-canvas/workflows/<id>.md`, next to its knowledge base, so they are
// reviewed in git like code; any other folder keeps them in the app's data folder
// (`<data>/workflows/projects/<hash>/`). The app's shipped workflows (defaults.ts) show in every
// project; a project's file with the same id is its own copy and replaces it there.
//
// Every file is read through the same parser and validator as the editor's drafts, and scanned for
// secrets and personal details as the knowledge base is (server/knowledge/scan.ts): a file that
// fails is never run, and Settings shows it with the reason. Nothing in a file is ever executed.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  formatWorkflow, freeId, ID, MAX_WORKFLOW_BYTES, parseWorkflowText, validateWorkflow,
  type Workflow, type WorkflowDraft, type WorkflowProblem, type WorkflowProjectView, type WorkflowRefusal, type WorkflowView,
} from '../../shared/workflows.ts';
import { refusal, scanText } from '../knowledge/scan.ts';

export const REPO_DIR = path.join('.agent-canvas', 'workflows');
/** A project keeps at most this many workflow files; more are not read. */
export const MAX_FILES = 100;

/** A draft the store will not save, with each reason. */
export class WorkflowInvalid extends Error {
  constructor(readonly problems: WorkflowProblem[]) {
    super(problems.map((p) => p.message).join(' '));
  }
}

export interface WorkflowStoreDeps {
  /** `<data>/workflows`. */
  dataDir: string;
  /** The project a folder belongs to (a checkout's main worktree) and whether it is a git repository. */
  project(folder: string): Promise<{ root: string; repo: boolean }>;
  /** Shipped with the app. */
  builtins: readonly Workflow[];
  /** Words that identify the owner (email, account name, home folder), kept out of every file. */
  personal?(): string[];
}

export interface StoreInfo { folder: string; kind: 'repo' | 'app'; dir: string }

export class WorkflowStore {
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly deps: WorkflowStoreDeps) {}

  async info(folder: string): Promise<StoreInfo> {
    const { root, repo } = await this.deps.project(folder);
    if (repo) return { folder: root, kind: 'repo', dir: path.join(root, REPO_DIR) };
    const key = createHash('sha1').update(root).digest('hex').slice(0, 16);
    return { folder: root, kind: 'app', dir: path.join(this.deps.dataDir, 'projects', key) };
  }

  /** The project folders that keep workflows in the app's data folder. */
  async appProjects(): Promise<string[]> {
    const dir = path.join(this.deps.dataDir, 'projects');
    const names = await fs.readdir(dir).catch(() => [] as string[]);
    const out: string[] = [];
    for (const n of names) {
      const folder = await fs.readFile(path.join(dir, n, 'folder.txt'), 'utf8').catch(() => null);
      if (folder !== null && folder.trim() !== '') out.push(folder.trim());
    }
    return out;
  }

  /** The shipped workflows, the project's own, and the files that could not be read. */
  async view(folder: string): Promise<WorkflowProjectView> {
    const info = await this.info(folder);
    const names = (await fs.readdir(info.dir).catch(() => [] as string[])).filter((n) => n.endsWith('.md') && !/^readme\.md$/i.test(n)).sort();
    const own: WorkflowView[] = [];
    const refused: WorkflowRefusal[] = [];
    for (const name of names.slice(0, MAX_FILES)) {
      const file = path.join(info.dir, name);
      const id = name.slice(0, -3);
      let text: string;
      try {
        const st = await fs.stat(file);
        if (!st.isFile()) continue;
        if (st.size > MAX_WORKFLOW_BYTES) { refused.push({ file: name, problems: [{ message: `Not read: it is larger than ${MAX_WORKFLOW_BYTES / 1024} KB.` }] }); continue; }
        text = await fs.readFile(file, 'utf8');
      } catch { continue; }
      if (!ID.test(id)) { refused.push({ file: name, problems: [{ message: 'Not read: a workflow’s file name is lowercase words joined by hyphens.' }] }); continue; }
      const finding = scanText(text, { inRepo: info.kind === 'repo', personal: this.deps.personal?.() ?? [] });
      if (finding) { refused.push({ file: name, problems: [{ message: `Not read: ${refusal(finding)}`.replace(/knowledge base/g, 'workflow') }] }); continue; }
      const { draft, problems } = parseWorkflowText(text);
      const all = [...problems, ...validateWorkflow(draft)];
      if (all.length > 0) { refused.push({ file: name, problems: all }); continue; }
      const builtin = this.deps.builtins.some((b) => b.id === id);
      own.push({ id, ...draft, source: builtin ? 'override' : 'project', file });
    }
    if (names.length > MAX_FILES) refused.push({ file: `${names.length - MAX_FILES} more files`, problems: [{ message: `Not read: a project keeps at most ${MAX_FILES} workflows.` }] });
    const ownIds = new Set(own.map((w) => w.id));
    const shipped: WorkflowView[] = this.deps.builtins.filter((b) => !ownIds.has(b.id)).map((b) => ({ ...b, source: 'builtin', file: null }));
    // The project's own first, then the shipped ones, each by name.
    const byName = (a: WorkflowView, b: WorkflowView) => a.name.localeCompare(b.name);
    return { folder: info.folder, kind: info.kind, dir: info.dir, workflows: [...own.sort(byName), ...shipped.sort(byName)], refused };
  }

  /** The workflows that can be run in a folder's project. */
  async list(folder: string): Promise<WorkflowView[]> {
    return (await this.view(folder)).workflows;
  }

  /** Checks and writes a workflow: over `id` (a shipped one becomes the project's copy), or as a
      new file named after it. Throws WorkflowInvalid with each problem. */
  async save(folder: string, id: string | null, draft: WorkflowDraft): Promise<WorkflowView> {
    const clean = tidy(draft);
    const problems = validateWorkflow(clean);
    if (problems.length > 0) throw new WorkflowInvalid(problems);
    const info = await this.info(folder);
    const text = formatWorkflow(clean);
    const finding = scanText(text, { inRepo: info.kind === 'repo', personal: this.deps.personal?.() ?? [] });
    if (finding) throw new WorkflowInvalid([{ message: `Not saved: ${refusal(finding)}`.replace(/knowledge base/g, 'workflow') }]);
    const current = await this.view(folder);
    if (id !== null && !ID.test(id)) throw new WorkflowInvalid([{ message: 'That is not a workflow id.' }]);
    const target = id ?? freeId(clean.name, new Set([...current.workflows.map((w) => w.id), ...current.refused.map((r) => r.file.replace(/\.md$/, ''))]));
    const file = path.join(info.dir, `${target}.md`);
    await this.serial(async () => {
      await fs.mkdir(info.dir, { recursive: true });
      if (info.kind === 'app') await fs.writeFile(path.join(info.dir, 'folder.txt'), info.folder);
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, text);
      await fs.rename(tmp, file);
    });
    const builtin = this.deps.builtins.some((b) => b.id === target);
    return { id: target, ...clean, source: builtin ? 'override' : 'project', file };
  }

  /** Deletes a project's file; for its copy of a shipped workflow, the shipped one shows again. */
  async remove(folder: string, id: string): Promise<void> {
    if (!ID.test(id)) throw new WorkflowInvalid([{ message: 'That is not a workflow id.' }]);
    const info = await this.info(folder);
    const file = path.join(info.dir, `${id}.md`);
    const exists = await fs.stat(file).then((s) => s.isFile(), () => false);
    if (!exists) {
      throw new WorkflowInvalid([{ message: this.deps.builtins.some((b) => b.id === id)
        ? 'A shipped workflow cannot be deleted; edit it to keep the project’s own copy.'
        : 'There is no such workflow in this project.' }]);
    }
    await this.serial(() => fs.unlink(file));
  }

  private serial(job: () => Promise<void>): Promise<void> {
    const next = this.writing.catch(() => {}).then(job);
    this.writing = next;
    return next;
  }
}

/** A draft as it is saved: trimmed text, a step's `after` kept to the steps above it. */
export function tidy(d: WorkflowDraft): WorkflowDraft {
  return {
    name: d.name.replace(/\s+/g, ' ').trim(),
    description: d.description.replace(/\s+/g, ' ').trim(),
    ...(d.notes?.trim() ? { notes: d.notes.trim() } : {}),
    steps: d.steps.map((s) => ({
      ...s,
      id: s.id.trim(),
      title: s.title.replace(/\s+/g, ' ').trim(),
      prompt: s.prompt.replace(/\r\n/g, '\n').trim(),
      provider: s.provider.trim(),
      model: s.model?.trim() ? s.model.trim() : null,
      effort: s.effort?.trim() ? s.effort.trim() : null,
      after: [...new Set(s.after.map((a) => a.trim()).filter((a) => a !== ''))],
      done: s.done.replace(/\s+/g, ' ').trim(),
    })),
  };
}
