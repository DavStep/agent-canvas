// Driving Agent canvas itself, for "verify in the installed app" (AGENTS.md, docs/browser.md). The
// instance is always a new process this app starts: a demo (`--demo`), which keeps everything in a
// throwaway profile under the temp folder and starts no real Claude or Codex, hidden so it never
// shows a window or takes focus. Nothing here can name the owner's running app: there is no attach,
// no pid and no port to connect to, only a program to start and, later, that same child to end.
import os from 'node:os';
import path from 'node:path';

export type AppBuild = 'installed' | 'packaged' | 'dev';
export const APP_BUILDS: readonly AppBuild[] = ['installed', 'packaged', 'dev'];

export const INSTALLED_APP = '/Applications/Agent canvas.app';
const BUNDLE_EXE = path.join('Contents', 'MacOS', 'Agent canvas');

/** Seeded states, shown with invented sessions: nothing of the owner's is read or written. */
export const FIXTURES = {
  default: {
    about: 'The demo canvas: sessions working, one waiting on a permission ("Needs you"), one finished with a long answer, a plan, tasks, a diff and a walkthrough (card demo-purchases), idle ones, a Codex chat.',
    args: ['--demo'], env: {},
  },
  large: {
    about: 'Many sessions across zones, with interrupted ones (cut off by a usage limit, and by its process ending).',
    args: ['--demo=large'], env: {},
  },
  turns: {
    about: 'Cards follow scripted turns: working, waiting on an approval, then finished with screenshots "To look at".',
    args: ['--demo'], env: { AGENT_CANVAS_DEMO_TURNS: '1' },
  },
  artifacts: {
    about: 'Every session has a plan, a task list and a changed file (the artifact strip on each card).',
    args: ['--demo'], env: { AGENT_CANVAS_DEMO_ARTIFACTS: 'all' },
  },
  update: {
    about: 'The demo canvas with "Update ready" showing.',
    args: ['--demo'], env: { AGENT_CANVAS_DEMO_UPDATE: '1' },
  },
} as const satisfies Record<string, { about: string; args: readonly string[]; env: Record<string, string> }>;

export type FixtureName = keyof typeof FIXTURES;
export const FIXTURE_NAMES = Object.keys(FIXTURES) as [FixtureName, ...FixtureName[]];

export interface LaunchSpec {
  build: AppBuild;
  executablePath: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  /** What must exist before it can start, for a clear refusal. */
  needs: string[];
  /** A dev build's package.json: Electron run on a script reports its own version, not the app's. */
  versionFile?: string;
}

/** The variables a launched instance gets from this process: the plain ones a program needs, and
    none that steer Agent canvas, Electron or Playwright. */
const PASSED = ['HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'PATH', 'TERM'] as const;

/** How the instance is started. `--demo` is always among the arguments, AGENT_CANVAS_HIDDEN keeps
    it off screen, and AGENT_CANVAS_HOME points at a throwaway folder, so even a build that did not
    know `--demo` could not write into the owner's data. */
export function launchSpec(build: AppBuild, checkout: string | null, fixture: FixtureName, opts: { env: NodeJS.ProcessEnv; scratch: string; installed?: string }): LaunchSpec {
  const fx = FIXTURES[fixture];
  const env: Record<string, string> = {};
  for (const key of PASSED) {
    const value = opts.env[key];
    if (value !== undefined) env[key] = value;
  }
  Object.assign(env, fx.env, {
    AGENT_CANVAS_HIDDEN: '1',
    AGENT_CANVAS_HOME: path.join(opts.scratch, 'home'),
    CLAUDE_HOME: path.join(opts.scratch, 'claude'),
    CODEX_HOME: path.join(opts.scratch, 'codex'),
  });
  if (build === 'installed') {
    const bundle = opts.installed ?? INSTALLED_APP;
    const exe = path.join(bundle, BUNDLE_EXE);
    return { build, executablePath: exe, args: [...fx.args], env, cwd: os.tmpdir(), needs: [exe] };
  }
  if (checkout === null) throw new Error('A dev or packaged build needs its checkout.');
  const root = path.resolve(checkout);
  if (build === 'packaged') {
    const exe = path.join(root, 'release.noindex', `mac-${process.arch === 'x64' ? 'x64' : 'arm64'}`, 'Agent canvas.app', BUNDLE_EXE);
    return { build, executablePath: exe, args: [...fx.args], env, cwd: os.tmpdir(), needs: [exe] };
  }
  const exe = path.join(root, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron');
  const main = path.join(root, 'dist-electron', 'main.js');
  return { build, executablePath: exe, args: [main, ...fx.args], env, cwd: root, needs: [exe, main], versionFile: path.join(root, 'package.json') };
}

/** Whether a launched instance's profile folder is a throwaway one: under the temp folder, and
    never the real app's. An instance that says otherwise is ended at once. */
export function isThrowawayProfile(userData: string, tmp: string = os.tmpdir(), home: string = os.homedir()): boolean {
  const p = path.resolve(userData);
  const real = [path.join(home, 'Library', 'Application Support', 'Agent canvas'), path.join(home, '.agent-canvas')];
  if (real.some((r) => p === r || p.startsWith(r + path.sep))) return false;
  const roots = [path.resolve(tmp), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'];
  return roots.some((r) => p.startsWith(r + path.sep));
}
