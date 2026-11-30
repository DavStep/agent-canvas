import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURES, FIXTURE_NAMES, INSTALLED_APP, isThrowawayProfile, launchSpec } from './appTarget.ts';

const scratch = path.join(os.tmpdir(), 'agent-canvas-verify-test');
const env = {
  HOME: '/Users/someone', PATH: '/usr/bin', LANG: 'en_US.UTF-8',
  AGENT_CANVAS_HOME: '/Users/someone/.agent-canvas', AGENT_CANVAS_BROWSER_DIR: '/x', CLAUDE_HOME: '/Users/someone/.claude',
  ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--inspect', ANTHROPIC_API_KEY: 'sk-secret', PLAYWRIGHT_BROWSERS_PATH: '/y',
};

describe('launchSpec', () => {
  it('always starts a hidden demo with a throwaway home, whatever the build and fixture', () => {
    for (const build of ['installed', 'packaged', 'dev'] as const) {
      for (const fixture of FIXTURE_NAMES) {
        const spec = launchSpec(build, '/work/project', fixture, { env, scratch });
        expect(spec.args.some((a) => a === '--demo' || a.startsWith('--demo=')), `${build} ${fixture}`).toBe(true);
        expect(spec.env.AGENT_CANVAS_HIDDEN).toBe('1');
        for (const key of ['AGENT_CANVAS_HOME', 'CLAUDE_HOME', 'CODEX_HOME'] as const) {
          expect(spec.env[key]!.startsWith(scratch + path.sep), key).toBe(true);
        }
      }
    }
  });

  it('passes none of this app\'s own steering variables or secrets on', () => {
    const spec = launchSpec('installed', null, 'default', { env, scratch });
    expect(spec.env.HOME).toBe('/Users/someone');
    expect(spec.env.PATH).toBe('/usr/bin');
    for (const key of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'ANTHROPIC_API_KEY', 'PLAYWRIGHT_BROWSERS_PATH', 'AGENT_CANVAS_BROWSER_DIR']) expect(spec.env[key], key).toBeUndefined();
  });

  it('names the program of each build', () => {
    const installed = launchSpec('installed', null, 'default', { env, scratch });
    expect(installed.executablePath).toBe(path.join(INSTALLED_APP, 'Contents', 'MacOS', 'Agent canvas'));
    expect(installed.args).toEqual(['--demo']);
    expect(launchSpec('installed', null, 'default', { env, scratch, installed: '/tmp/x/Agent canvas.app' }).executablePath).toBe('/tmp/x/Agent canvas.app/Contents/MacOS/Agent canvas');

    const packaged = launchSpec('packaged', '/work/project', 'large', { env, scratch });
    expect(packaged.executablePath).toMatch(/^\/work\/project\/release\.noindex\/mac-(arm64|x64)\/Agent canvas\.app\/Contents\/MacOS\/Agent canvas$/);
    expect(packaged.args).toEqual(['--demo=large']);

    const dev = launchSpec('dev', '/work/project', 'turns', { env, scratch });
    expect(dev.executablePath).toBe('/work/project/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
    expect(dev.args).toEqual(['/work/project/dist-electron/main.js', '--demo']);
    expect(dev.env.AGENT_CANVAS_DEMO_TURNS).toBe('1');
    expect(dev.cwd).toBe('/work/project');
    expect(dev.needs).toEqual([dev.executablePath, '/work/project/dist-electron/main.js']);
    // Its version is read from the checkout: Electron run on a script reports Electron's own.
    expect(dev.versionFile).toBe('/work/project/package.json');
    expect(installed.versionFile).toBeUndefined();
    expect(packaged.versionFile).toBeUndefined();
    expect(() => launchSpec('dev', null, 'default', { env, scratch })).toThrow(/checkout/);
  });

  it('offers the seeded states by name', () => {
    expect(FIXTURE_NAMES).toEqual(['default', 'large', 'turns', 'artifacts', 'update']);
    for (const name of FIXTURE_NAMES) expect(FIXTURES[name].about.length).toBeGreaterThan(20);
  });
});

describe('isThrowawayProfile', () => {
  const home = '/Users/someone';
  it('is true only under a temp folder, and never for the owner\'s data', () => {
    expect(isThrowawayProfile('/var/folders/ab/cd/T/agent-canvas-demo-x1', '/var/folders/ab/cd/T', home)).toBe(true);
    expect(isThrowawayProfile('/private/var/folders/ab/cd/T/agent-canvas-demo-x1', '/var/folders/ab/cd/T', home)).toBe(true);
    expect(isThrowawayProfile('/tmp/agent-canvas-demo-x1', '/var/folders/ab/cd/T', home)).toBe(true);
    expect(isThrowawayProfile(`${home}/Library/Application Support/Agent canvas`, '/var/folders/ab/cd/T', home)).toBe(false);
    expect(isThrowawayProfile(`${home}/Library/Application Support/Agent canvas/Partitions/x`, '/var/folders/ab/cd/T', home)).toBe(false);
    expect(isThrowawayProfile(`${home}/.agent-canvas`, '/var/folders/ab/cd/T', home)).toBe(false);
    expect(isThrowawayProfile(`${home}/Documents/profile`, '/var/folders/ab/cd/T', home)).toBe(false);
    // A temp folder that is itself inside the owner's data does not count.
    expect(isThrowawayProfile(`${home}/.agent-canvas/tmp/p`, `${home}/.agent-canvas/tmp`, home)).toBe(false);
    expect(isThrowawayProfile('/var/folders/ab/cd/T/../../../../../Users/someone/.agent-canvas', '/var/folders/ab/cd/T', home)).toBe(false);
  });
});
