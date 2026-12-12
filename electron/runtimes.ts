// Inspect exactly the installation selected for the next process. The renderer can
// select a row, but cannot supply a package, executable or command to run.
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Provider } from '../shared/chat.ts';
import type { RuntimeAvailability, RuntimeScope, RuntimeView } from '../shared/runtimes.ts';
import { findProgram } from '../server/engines/acp/which.ts';

import { brewInstall, brewRelease, brewVersion, claudeRelease, claudeSettingsFiles, compareRuntimeVersions, npmRelease } from './runtimeReleases.ts';

interface Dependencies {
  executable(provider: Provider, scope: RuntimeScope): Promise<string | null>;
  env: Record<string, string>;
  busy(provider: Provider): boolean;
  openChatGPT(app: string): Promise<string>;
  canvasUpdates(target: string): Promise<string>;
  canvasRelease(): Promise<string | null>;
  lookup?(url: string): Promise<string>;
  home?: string;
}

function execute(file: string, args: string[], env: Record<string, string>, timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { cwd: '/', env, timeout, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) resolve(stdout.trim());
      else reject(new Error(error.killed ? 'The updater timed out. Check the installed version.' :
        stderr.trim().slice(-500) || error.message));
    });
    child.stdin?.end();
  });
}

interface Installation {
  view: RuntimeView;
  resolved: string | null;
  check?: () => Promise<RuntimeAvailability>;
  apply?: (target: string) => Promise<string>;
  checkInHost?: () => Promise<string>;
}

export function nativeRuntimes(deps: Dependencies) {
  const pending = new Set<Provider>();
  const lookup = deps.lookup ?? (async url => {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
    if (!response.ok) throw new Error('The release service returned HTTP ' + response.status + '.');
    return response.text();
  });
  async function inspect(provider: Provider, scope: RuntimeScope): Promise<Installation> {
    const file = await deps.executable(provider, scope);
    const resolved = file && await realpath(file).catch(() => null);
    const env = { ...deps.env, PATH: [file && path.dirname(file), deps.env.PATH].filter(Boolean).join(':') };
    const version = file && resolved ? await execute(file, ['--version'], env, 5000).then(out =>
      out.match(/\b\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?/)?.[0] ?? null, () => null) : null;
    const view: RuntimeView = { provider, scope, path: file, version, manager: resolved ? 'No supported updater' : 'Executable unavailable',
      action: null, availability: { state: 'unknown', reason: 'No supported availability check for this installation.' } };
    const install: Installation = { view, resolved };
    if (!file || !resolved) return install;
    if (provider === 'claude' && scope === 'canvas') {
      view.manager = 'Bundled with Agent canvas';
      install.check = async () => {
        const target = await deps.canvasRelease();
        return target ? { state: 'available', target } : { state: 'current' };
      };
      install.apply = deps.canvasUpdates;
      return install;
    }
    if (provider === 'codex' && resolved.endsWith('/ChatGPT.app/Contents/Resources/codex-cli/bin/codex')) {
      const bundle = resolved.slice(0, resolved.indexOf('/Contents/Resources/codex-cli/bin/codex'));
      view.manager = 'Bundled with ChatGPT';
      view.availability = { state: 'managed', reason: 'Check for a ChatGPT update in its app menu.' };
      view.action = 'chatgpt';
      install.checkInHost = async () => {
        const error = await deps.openChatGPT(bundle);
        if (error) throw new Error(error);
        return 'In the ChatGPT menu, choose Check for Updates.';
      };
      return install;
    }
    if (!version) {
      view.availability = { state: 'unknown', reason: 'Could not read the installed version.' };
      return install;
    }
    const pkg = provider === 'codex' ? '@openai/codex' : '@anthropic-ai/claude-code';
    const npmRoot = resolved.indexOf('/lib/node_modules/' + pkg + '/');
    const brew = brewInstall(resolved, provider);
    const home = deps.home ?? os.homedir();
    let program: string | null;
    let args: (target: string) => string[];
    if (brew) {
      view.manager = 'Homebrew';
      program = await findProgram(path.join(brew.prefix, 'bin/brew'), '');
      install.check = () => brewRelease(brew, version, a => execute(program!, a, { ...env, HOMEBREW_NO_AUTO_UPDATE: '1' }, 12_000), lookup);
      args = () => ['upgrade', '--' + brew.kind, brew.name];
    } else if (npmRoot > 0) {
      const prefix = resolved.slice(0, npmRoot);
      view.manager = 'npm';
      program = await findProgram(path.join(prefix, 'bin/npm'), '');
      install.check = () => npmRelease(version, pkg, a => execute(program!, a, env, 12_000));
      args = target => ['install', '--global', '--prefix', prefix, pkg + '@' + target];
    } else if (provider === 'claude' && path.dirname(resolved) === path.join(home, '.local/share/claude/versions')) {
      view.manager = 'Claude native installer';
      program = file;
      install.check = () => claudeRelease(version, a => execute(file, a, env, 12_000), lookup, claudeSettingsFiles(home, deps.env.CLAUDE_CONFIG_DIR));
      args = () => ['update'];
    } else return install;
    if (!program) {
      delete install.check;
      view.availability = { state: 'unknown', reason: 'The package manager executable is unavailable.' };
      return install;
    }

    install.apply = async target => {
      // The local catalog may predate the target the live Homebrew API just confirmed.
      const updateEnv = brew ? { ...env, HOMEBREW_AUTO_UPDATE_SECS: '0', HOMEBREW_API_AUTO_UPDATE_SECS: '0' } : env;
      await execute(program, args(target), updateEnv, 180_000);
      const after = await inspect(provider, scope);
      if (!after.view.version || after.view.path !== file || after.view.manager !== view.manager)
        throw new Error('The updater finished, but the selected installation could not be verified.');
      const expected = brewVersion(target);
      const order = compareRuntimeVersions(after.view.version, expected.base);
      const keg = after.resolved && brewInstall(after.resolved, provider)?.keg;
      if (order < 0 || (order === 0 && expected.revision > 0 && (!keg || brewVersion(keg).revision < expected.revision)))
        throw new Error('Update did not reach ' + target + '. Installed version is ' + (keg || after.view.version) + '.');
      return 'Installed version ' + (expected.revision ? keg : after.view.version) + '.';
    };
    return install;
  }

  async function checked(install: Installation) {
    if (install.check) {
      try {
        install.view.availability = await install.check();
        if (install.view.availability.state === 'available') install.view.action = install.view.manager === 'Bundled with Agent canvas' ? 'canvas' : 'update';
      } catch (err) {
        install.view.availability = { state: 'unknown', reason: err instanceof Error ? err.message : 'The release check failed.' };
      }
    }
    return install.view;
  }
  async function safeInspect(provider: Provider, scope: RuntimeScope): Promise<Installation> {
    try { return await inspect(provider, scope); }
    catch { return { resolved: null, view: { provider, scope, path: null, version: null, manager: 'Executable unavailable', action: null,
      availability: { state: 'unknown', reason: 'Could not locate this runtime.' } } }; }
  }
  let listing: Promise<RuntimeView[]> | undefined;
  async function list() {
    const groups = await Promise.all((['codex', 'claude'] as const).map(async provider => {
      const [canvas, terminal] = await Promise.all([safeInspect(provider, 'canvas'), safeInspect(provider, 'terminal')]);
      return Promise.all((terminal.resolved && terminal.resolved !== canvas.resolved ? [canvas, terminal] : [canvas]).map(checked));
    }));
    return groups.flat();
  }
  return {
    list: () => {
      if (!listing) {
        const request = list().finally(() => { if (listing === request) listing = undefined; });
        listing = request;
      }
      return listing;
    },
    async update(provider: Provider, scope: RuntimeScope, expected: string, manager: string, target: string | null) {
      if (pending.has(provider)) throw new Error('An update is already in progress.');
      pending.add(provider);
      try {
        const install = await inspect(provider, scope);
        if (expected !== install.view.path || manager !== install.view.manager) throw new Error('The selected installation changed. Refresh the runtime list.');
        if (install.checkInHost && target === null) return await install.checkInHost();
        const { availability } = await checked(install);
        if (availability.state === 'current') return 'No update available.';
        if (availability.state !== 'available') throw new Error(availability.reason);
        if (!install.apply || target !== availability.target) throw new Error('The available update changed. Review the refreshed version.');
        if (deps.busy(provider)) throw new Error('This provider has an active session. Try again after it finishes.');
        return await install.apply(target);
      } finally { pending.delete(provider); listing = undefined; }
    },
  };
}
