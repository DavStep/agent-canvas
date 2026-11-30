import { watch, type FSWatcher } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ProjectResult, ProjectRunState, RunSetup } from '../shared/projectRun.ts';
import { Terminals } from '../server/engines/acp/terminals.ts';
import { firstLocal } from '../shared/localUrl.ts';
import { confine, projectRoot, type ProjectFilesOptions } from './files.ts';
import { configDirectory, evidenceNames, readSetup, saveSetup } from './projectRunConfig.ts';

const id = z.string().min(1).max(80);
const actionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['start', 'restart']), id, revision: z.string().length(64) }),
  z.strictObject({ kind: z.enum(['focus', 'stop']), id }),
  z.strictObject({ kind: z.literal('save'), previous: z.string().max(65536).nullable(), text: z.string().max(65536) }),
]);
interface Result extends ProjectResult { term?: string }
interface Project {
  root: string; disk: string; setup: RunSetup; results: Map<string, Result>; selected: string | null;
  watched: boolean; outputVisible?: boolean; rootWatch?: FSWatcher; configWatch?: FSWatcher;
  refresh?: NodeJS.Timeout; publish?: NodeJS.Timeout;
}

/** Owned by the main window. No session or agent tool has access to this registry. */
export class ProjectRuns {
  private projects = new Map<string, Project>();
  private queue = new Map<string, Promise<unknown>>();
  private closed = false;
  constructor(private folders: ProjectFilesOptions, private terms: Terminals,
    private changed: (root: string, state: ProjectRunState) => void) {}

  private serial<T>(root: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.queue.get(root) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(fn);
    this.queue.set(root, next);
    return next.finally(() => { if (this.queue.get(root) === next) this.queue.delete(root); });
  }
  private state(p: Project): ProjectRunState {
    const selected = p.selected && p.results.get(p.selected);
    const log = p.outputVisible && selected && selected.term ? this.terms.output(p.root, selected.term) : null;
    return { setup: p.setup, results: [...p.results.values()].map(({ term, ...result }) => result),
      selected: p.selected, output: log ? (log.truncated ? '…\n' : '') + log.output : '' };
  }
  output(root: string, visible: boolean) {
    const p = this.projects.get(root);
    if (!p?.watched || !!p.outputVisible === visible) return;
    p.outputVisible = visible;
    this.notify(p);
  }
  private notify(p: Project) {
    if (!p.watched || p.publish) return;
    p.publish = setTimeout(() => { p.publish = undefined; this.changed(p.root, this.state(p)); }, 60);
  }
  private schedule(p: Project, replaceWatcher = false) {
    // Editors use atomic rename, including replacement of the entire config directory.
    if (replaceWatcher) { p.configWatch?.close(); p.configWatch = undefined; }
    clearTimeout(p.refresh);
    p.refresh = setTimeout(() => { void this.serial(p.root, async () => {
      if (!p.watched) return;
      await this.watchConfig(p);
      p.setup = await readSetup(p.disk);
      this.notify(p);
    }).catch(() => {}); }, 75);
  }
  private async watchConfig(p: Project) {
    if (p.configWatch) return;
    const dir = await configDirectory(p.disk).catch(() => null);
    if (dir && p.watched) {
      try {
        p.configWatch = watch(dir, { persistent: false }, (_, name) => {
          if (!name || name === 'run.json') this.schedule(p);
        }).on('error', () => this.schedule(p, true));
      } catch { /* A concurrent rename is also observed by the root watcher. */ }
    }
  }
  watch(root: string, on: boolean) {
    return this.serial(root, async () => {
      let p = this.projects.get(root);
      if (!on) { if (p) this.detach(p); return; }
      const disk = await projectRoot(root, this.folders);
      if (this.closed) return;
      if (!p) {
        p = { root, disk, setup: { targets: [], text: null, revision: '' }, results: new Map(), selected: null, watched: false };
        this.projects.set(root, p);
      }
      const project = p;
      if (!p.rootWatch) {
        p.rootWatch = watch(disk, { persistent: false }, (_, name) => {
          if (!name || evidenceNames.has(name)) this.schedule(project, !name || name === '.agent-canvas');
        }).on('error', () => this.schedule(project));
      }
      p.watched = true;
      await this.watchConfig(p);
      p.setup = await readSetup(disk);
      if (p.watched) this.changed(root, this.state(p));
    });
  }
  private detach(p: Project) {
    p.watched = false; p.outputVisible = false;
    p.rootWatch?.close(); p.rootWatch = undefined;
    p.configWatch?.close(); p.configWatch = undefined;
    clearTimeout(p.refresh); clearTimeout(p.publish); p.publish = undefined;
    for (const r of p.results.values()) if (r.status !== 'running') this.forget(p, r);
    if (!p.results.size) this.projects.delete(p.root);
  }
  private forget(p: Project, r: Result) {
    if (r.term) this.terms.release(p.root, r.term);
    p.results.delete(r.target.id);
    if (p.selected === r.target.id) p.selected = null;
  }
  result(root: string, instance: string) {
    const p = this.projects.get(root);
    const r = p?.selected && p.results.get(p.selected);
    if (!p?.watched || !r || r.instance !== instance) throw new Error('This result is no longer selected.');
    return r;
  }
  action(root: string, input: unknown) {
    return this.serial(root, async () => {
      const disk = await projectRoot(root, this.folders);
      const p = this.projects.get(root);
      if (!p?.watched || disk !== p.disk) throw new Error('Reopen Run for this project.');
      const op = actionSchema.parse(input);
      if (op.kind === 'save') {
        await saveSetup(disk, op.previous, op.text);
        p.setup = await readSetup(disk);
      } else {
        const old = p.results.get(op.id);
        if (op.kind === 'focus' || op.kind === 'stop') {
          if (!old) throw new Error('That result is gone.');
          p.selected = op.id;
          if (op.kind === 'stop') await this.stop(p, old);
        } else if (op.kind === 'start' && old?.status === 'running') {
          p.selected = op.id;
        } else if (op.kind === 'start' || op.kind === 'restart') {
          const setup = await readSetup(disk);
          p.setup = setup;
          const target = setup.targets.find(t => t.id === op.id);
          if (!target || setup.revision !== op.revision) {
            this.notify(p);
            throw new Error('Targets changed. Review the current command and choose again.');
          }
          if (old?.status === 'open' && target.type === 'url' && old.url === target.url) {
            old.target = target;
            p.selected = op.id;
            this.changed(root, this.state(p));
            return;
          }
          const cwd = target.type === 'url' ? disk : await confine(disk, [target.cwd ?? '.']);
          if (old) { await this.stop(p, old); this.forget(p, old); }
          if (this.closed || !p.watched) throw new Error('Project Run closed.');
          const r: Result = { target, instance: randomUUID(), status: target.type === 'url' ? 'open' : 'running',
            url: target.type === 'terminal' ? undefined : target.url };
          if (target.type !== 'url') {
            const term = this.terms.create({ sessionId: root, command: target.command, cwd, outputByteLimit: 64 * 1024,
              env: [{ name: 'BROWSER', value: 'none' }] });
            r.term = term;
            let tail = '';
            this.terms.follow(term, chunk => {
              if (target.type === 'web' && !r.url) {
                const text = tail + chunk;
                const hit = firstLocal(text);
                if (hit && !hit.atEnd) { r.url = hit.url; this.notify(p); }
                tail = text.slice(-1024);
              }
              if (p.outputVisible && p.selected === target.id) this.notify(p);
            }, exit => {
              if (r.status !== 'stopped') r.status = exit.exitCode === 0 ? 'finished' : 'failed';
              r.exit = exit.signal ?? `exit ${exit.exitCode}`;
              if (!p.watched) { this.forget(p, r); if (!p.results.size) this.projects.delete(root); }
              else this.notify(p);
            });
          }
          p.results.set(op.id, r);
          p.selected = op.id;
        }
      }
      this.changed(root, this.state(p));
    });
  }
  private async stop(p: Project, r: Result) {
    if (r.status !== 'running' || !r.term) return;
    r.status = 'stopped';
    this.terms.kill(p.root, r.term);
    await this.terms.waitForExit(p.root, r.term);
  }
  detachAll() { for (const p of this.projects.values()) this.detach(p); }
  async close() {
    this.closed = true;
    this.detachAll();
    await Promise.all([...this.projects.values()].flatMap(p => [...p.results.values()].map(r => this.stop(p, r))));
    this.terms.releaseAll();
    this.projects.clear();
  }
}
