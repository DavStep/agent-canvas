import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import manifest from '../package.json' with { type: 'json' };

it('packaging restores a missing locked dependency without changing the checkout manifests', () => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'canvas-update-deps-'));
  const npm = (...args: string[]) => execFileSync('npm', args, {
    cwd, env: { ...process.env, npm_config_offline: 'true' }, encoding: 'utf8',
  });
  try {
    mkdirSync(path.join(cwd, 'layout'));
    writeFileSync(path.join(cwd, 'layout/package.json'), JSON.stringify({ name: 'layout-fixture', version: '1.0.0' }));
    const file = path.join(cwd, 'package.json');
    const lock = path.join(cwd, 'package-lock.json');
    const pkg = JSON.stringify({
      name: 'test-update', version: '1.0.0', dependencies: { 'layout-fixture': 'file:./layout' },
      scripts: { prepackage: manifest.scripts.prepackage, package: `node -e "require('layout-fixture/package.json')"` },
    });
    writeFileSync(file, pkg);
    npm('install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund');
    const locked = readFileSync(lock, 'utf8');
    expect(() => readFileSync(path.join(cwd, 'node_modules/layout-fixture/package.json'))).toThrow();
    npm('run', 'package');
    expect(readFileSync(file, 'utf8')).toBe(pkg);
    expect(readFileSync(lock, 'utf8')).toBe(locked);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
