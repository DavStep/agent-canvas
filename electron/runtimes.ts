// Inspect exactly the installation selected for the next process. The renderer can
// select a row, but cannot supply a package, executable or command to run.
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Provider } from '../shared/chat.ts';
import type { RuntimeScope, RuntimeView } from '../shared/runtimes.ts';
import { findProgram } from '../server/engines/acp/which.ts';

interface Dependencies {
  executable(provider: Provider, scope: RuntimeScope): Promise<string | null>;
  env: Record<string, string>;
  busy(provider: Provider): boolean;
  openChatGPT(app: string): Promise<string>;
  canvasUpdates(): Promise<string>;
  home?: string;
}

function execute(file: string, args: string[], env: Record<string, string>, timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { env, timeout, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) resolve(stdout.trim());
      else reject(new Error(error.killed ? 'The updater timed out. Check the installed version.' :
        stderr.trim().slice(-500) || error.message));
    });
    child.stdin?.end();
  });
}

export function nativeRuntimes(deps: Dependencies) {
  const pending = new Set<Provider>();
  async function inspect(provider: Provider, scope: RuntimeScope): Promise<{
    view: RuntimeView; resolved: string | null; update?: () => Promise<string>;
  }> {
    const file = await deps.executable(provider, scope);
    const resolved = file && await realpath(file).catch(() => null);
    const env = { ...deps.env, PATH: [file && path.dirname(file), deps.env.PATH].filter(Boolean).join(':') };
    const version = file && resolved ? await execute(file, ['--version'], env, 5000).then(out =>
      out.match(/\b\d+\.\d+\.\d+(?:[-+][\w.-]+)?/)?.[0] ?? null, () => null) : null;
    const view: RuntimeView = { provider, scope, path: file, version, manager: resolved ? 'No supported updater' : 'Executable unavailable', action: null };
    let update: (() => Promise<string>) | undefined;
    const home = deps.home ?? os.homedir();
    if (!file || !resolved) return { view, resolved, update };
    if (provider === 'claude' && scope === 'canvas') {
      view.manager = 'Bundled with Agent canvas';
      view.action = 'canvas';
      update = deps.canvasUpdates;
    } else if (provider === 'codex' && resolved.endsWith('/ChatGPT.app/Contents/Resources/codex-cli/bin/codex')) {
      const bundle = resolved.slice(0, resolved.indexOf('/Contents/Resources/codex-cli/bin/codex'));
      view.manager = 'Bundled with ChatGPT';
      view.action = 'chatgpt';
      update = async () => {
        const error = await deps.openChatGPT(bundle);
        if (error) throw new Error(error);
        return 'In the ChatGPT menu, choose Check for Updates.';
      };
    } else {
      let program: string | null = null;
      let args: string[] = [];
      const brew = resolved.match(/^(.+)\/Caskroom\/(codex|claude-code(?:@latest)?)\/[^/]+\/.+$/);
      const pkg = provider === 'codex' ? '@openai/codex' : '@anthropic-ai/claude-code';
      const npmRoot = resolved.indexOf('/lib/node_modules/' + pkg + '/');
      if (brew && (provider === 'codex' ? brew[2] === 'codex' : brew[2]!.startsWith('claude-code'))) {
        view.manager = 'Homebrew';
        program = await findProgram(path.join(brew[1]!, 'bin/brew'), '');
        args = ['upgrade', '--cask', brew[2]!];
      } else if (npmRoot > 0) {
        const prefix = resolved.slice(0, npmRoot);
        view.manager = 'npm';
        program = await findProgram(path.join(prefix, 'bin/npm'), '');
        args = ['install', '--global', '--prefix', prefix, pkg + '@latest'];
      } else if (provider === 'claude' && path.dirname(resolved) === path.join(home, '.local/share/claude/versions')) {
        view.manager = 'Claude native installer';
        program = file;
        args = ['update'];
      }
      if (program) {
        const updater = program;
        view.action = 'update';
        update = async () => {
          await execute(updater, args, env, 180_000);
          const after = await inspect(provider, scope);
          if (!after.view.version || after.view.path !== file || after.view.manager !== view.manager)
            throw new Error('The updater finished, but the selected installation could not be verified. Refresh the runtime list.');
          return after.view.version === version ? `Updater finished. Installed version remains ${version}.` : `Installed version ${after.view.version}.`;
        };
      } else if (view.manager !== 'No supported updater') view.manager += ' · updater unavailable';
    }
    return { view, resolved, update };
  }
  return {
    async list(): Promise<RuntimeView[]> {
      const groups = await Promise.all((['codex', 'claude'] as const).map(async provider => {
        const [canvas, terminal] = await Promise.all([inspect(provider, 'canvas'), inspect(provider, 'terminal')]);
        return terminal.resolved && terminal.resolved !== canvas.resolved ? [canvas.view, terminal.view] : [canvas.view];
      }));
      return groups.flat();
    },
    async update(provider: Provider, scope: RuntimeScope, expected: string, manager: string) {
      if (pending.has(provider)) throw new Error('An update is already in progress.');
      pending.add(provider);
      try {
        const { view, update } = await inspect(provider, scope);
        if (expected !== view.path || manager !== view.manager) throw new Error('The selected installation changed. Refresh the runtime list.');
        if (!update) throw new Error('This installation has no supported updater.');
        if (deps.busy(provider)) throw new Error('This provider has an active session. Try again after it finishes.');
        return await update();
      } finally { pending.delete(provider); }
    },
  };
}
