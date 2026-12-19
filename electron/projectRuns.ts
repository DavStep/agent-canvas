import { watch, type FSWatcher } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PortListener, ProjectResult, ProjectRunState, RunSetup } from '../shared/projectRun.ts';
import { Terminals } from '../server/engines/acp/terminals.ts';
import { firstLocal } from '../shared/localUrl.ts';
import { confine, projectRoot, type ProjectFilesOptions } from './files.ts';
import { configDirectory, evidenceNames, readSetup, saveSetup, targetPort } from './projectRunConfig.ts';
import { atPort, availablePort, bindFailurePort, inspectListener, type PortPlan, type CommandTarget } from './projectRunPorts.ts';

const id = z.string().min(1).max(80);
const actionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['start', 'restart']), id, revision: z.string().length(64) }),
  z.strictObject({ kind: z.enum(['openAnyway', 'anotherPort']), id, revision: z.string().length(64), instance: z.string().uuid() }),
  z.strictObject({ kind: z.enum(['focus', 'stop']), id }),
  z.strictObject({ kind: z.literal('save'), previous: z.string().max(65536).nullable(), text: z.string().max(65536) }),
]);
interface Result extends ProjectResult { term?: string; startup?: NodeJS.Timeout; revision: string }
interface Project {
  root: string; disk: string; setup: RunSetup; results: Map<string, Result>; selected: string | null;
  watched: boolean; outputVisible?: boolean; rootWatch?: FSWatcher; configWatch?: FSWatcher;
  refresh?: NodeJS.Timeout; publish?: NodeJS.Timeout;
}

/** Only the main window controls runs. Agents can read a limited projection. */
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
    return { setup: p.setup, results: [...p.results.values()].map(({ term, startup, revision, ...result }) => result),
      selected: p.selected, output: log && !(log.exitStatus?.exitCode && bindFailurePort(log.output)) ? (log.truncated ? '…\n' : '') + log.output : '' };
  }
  /** Never attach, refresh, focus or expose a command, URL, listener or output. */
  status(root: string) {
    const p = this.projects.get(root);
    return p && [...p.results.values()].map(({ target, status, url }) => ({
      id: target.id, type: target.type, status, hasAddress: !!url, selected: p.selected === target.id,
    }));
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
    for (const r of p.results.values()) if (!r.term || r.status !== 'running') this.forget(p, r);
    if (!p.results.size) this.projects.delete(p.root);
  }
  private forget(p: Project, r: Result) {
    clearTimeout(r.startup);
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
        } else if (op.kind === 'start' && old?.status === 'running' && old.term) {
          p.selected = op.id;
        } else if ('revision' in op) {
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
          const resolving = 'instance' in op;
          if (resolving && (!old?.listener || old.status !== 'conflict' || old.instance !== op.instance || old.revision !== op.revision)) {
            throw new Error('This port conflict has changed. Choose Run again.');
          }
          const cwd = target.type === 'url' ? disk : await confine(disk, [target.cwd ?? '.']);
          let plan = target.type === 'url' ? undefined : await targetPort(cwd, target);
          if (!plan && old?.listener && old.revision === setup.revision && target.type !== 'url') {
            plan = { url: old.url ?? atPort('http://localhost/', old.listener.port) };
          }
          let command = target.type === 'url' ? '' : target.command;
          if (resolving && old?.listener) {
            const url = atPort(plan?.url ?? 'http://localhost/', old.listener.port);
            if (op.kind === 'openAnyway') {
              old.url = url;
              old.status = 'open';
              p.selected = op.id;
              this.changed(root, this.state(p));
              return;
            }
            if (!plan?.otherPort || !old.canChangePort) throw new Error('This target requires its configured port.');
            const port = await availablePort();
            command = plan.otherPort(port);
            plan = { ...plan, url: atPort(plan.url, port) };
          }
          if (old?.term) await this.stop(p, old);
          const listener = plan && await inspectListener(disk, plan.url);
          if (this.closed || !p.watched) throw new Error('Project Run closed.');
          if (old?.listener?.sameProject && listener?.sameProject && old.listener.pid === listener.pid
              && old.url === plan?.url && old.revision === setup.revision) {
            p.selected = op.id;
            this.changed(root, this.state(p));
            return;
          }
          if (old) this.forget(p, old);
          const r: Result = { target, revision: setup.revision, instance: randomUUID(),
            status: target.type === 'url' ? 'open' : 'running', url: target.type === 'url' ? target.url : undefined };
          if (plan && listener) this.useListener(r, plan.url, listener, plan);
          else if (target.type !== 'url') {
            if (command !== target.command) r.target = { ...target, command };
            this.launch(p, r, target, cwd, command, plan);
          }
          p.results.set(op.id, r);
          p.selected = op.id;
        }
      }
      this.changed(root, this.state(p));
    });
  }
  private useListener(r: Result, url: string, listener: PortListener, plan?: PortPlan) {
    r.listener = listener;
    r.status = listener.sameProject ? 'running' : 'conflict';
    r.url = listener.sameProject ? url : undefined;
    r.canChangePort = !!plan?.otherPort;
    delete r.exit;
  }
  private launch(p: Project, r: Result, target: CommandTarget, cwd: string, command: string, plan?: PortPlan) {
    const term = this.terms.create({ sessionId: p.root, command, cwd, outputByteLimit: 64 * 1024,
      env: [{ name: 'BROWSER', value: 'none' }] });
    r.term = term;
    // A configured URL can become someone else's between preflight and bind.
    // For quiet servers, wait for project ownership before opening that address.
    // Loud servers can announce a different port (e.g. Vite's automatic fallback).
    if (plan && target.type === 'web') this.awaitPreview(p, r, plan.url);
    let tail = '';
    this.terms.follow(term, chunk => {
      if (target.type === 'web' && !r.url) {
        const text = tail + chunk;
        const hit = firstLocal(text);
        if (hit && !hit.atEnd) {
          r.url = plan && new URL(hit.url).port === new URL(plan.url).port ? plan.url : hit.url;
          clearTimeout(r.startup);
          this.notify(p);
        }
        tail = text.slice(-1024);
      }
      if (p.outputVisible && p.selected === target.id) this.notify(p);
    }, exit => {
      clearTimeout(r.startup);
      // Serialize reconciliation with retry, zone removal and subsequent launches.
      void this.serial(p.root, async () => {
        if (this.closed || p.results.get(target.id) !== r) return;
        const output = this.terms.output(p.root, term).output;
        const port = exit.exitCode && r.status !== 'stopped' ? bindFailurePort(output, plan) : undefined;
        if (port) {
          const url = atPort(plan?.url ?? 'http://localhost/', port);
          this.terms.release(p.root, term);
          delete r.term;
          const listener = await inspectListener(p.disk, url);
          if (this.closed || p.results.get(target.id) !== r) return;
          this.useListener(r, url, listener ?? { port, sameProject: false }, plan);
        } else {
          if (r.status !== 'stopped') r.status = exit.exitCode === 0 ? 'finished' : 'failed';
          r.exit = exit.signal ?? `exit ${exit.exitCode}`;
        }
        if (!p.watched) { this.forget(p, r); if (!p.results.size) this.projects.delete(p.root); }
        else this.notify(p);
      }).catch(() => {});
    });
  }
  private awaitPreview(p: Project, r: Result, url: string, attempt = 0) {
    const active = () => !this.closed && p.results.get(r.target.id) === r && !!r.term
      && r.status === 'running' && !r.url && !this.terms.output(p.root, r.term).exitStatus;
    r.startup = setTimeout(async () => {
      if (!active()) return;
      const listener = await inspectListener(p.disk, url);
      if (!active()) return;
      if (listener?.sameProject || (!listener && attempt === 8)) {
        // If startup timed out, the ordinary preview supplies its connection error and retry.
        r.url = url;
        this.notify(p);
      } else if (attempt < 8) this.awaitPreview(p, r, url, attempt + 1);
    }, Math.min(100 * 2 ** attempt, 2000));
    r.startup.unref();
  }
  private async stop(p: Project, r: Result) {
    if (r.status !== 'running' || !r.term) return;
    clearTimeout(r.startup);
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
