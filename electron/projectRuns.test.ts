import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RUN_FILE, type ProjectRunState } from '../shared/projectRun.ts';
import { Terminals } from '../server/engines/acp/terminals.ts';
import { ProjectRuns } from './projectRuns.ts';
import { readSetup } from './projectRunConfig.ts';

let root: string, service: ProjectRuns, terms: Terminals, state: ProjectRunState;
const write = (name: string, text: string) => fs.writeFile(path.join(root, name), text);
const config = (targets: object, primary?: string) => JSON.stringify({ targets, default: primary }, null, 2);
const terminal = { name: 'Check', type: 'terminal', command: 'pwd' };
const open = { name: 'Environment', type: 'url', url: 'http://127.0.0.1:3210' };
const act = (kind: 'start' | 'restart', id: string) => service.action(root, { kind, id, revision: state.setup.revision });
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-project-run-')));
  terms = new Terminals({ env: () => ({ PATH: process.env.PATH! }), shell: '/bin/sh' });
  service = new ProjectRuns({ roots: () => [root] }, terms, (_, s) => { state = s; });
});
afterEach(async () => { await service.close(); await fs.rm(root, { recursive: true, force: true }); });

it('watches config creation, atomic edits and deletion, and reads fresh evidence without overwriting overrides or tombstones', async () => {
  await write('package.json', JSON.stringify({ scripts: { dev: 'vite', start: 'vite', test: 'echo test' } }));
  await write('yarn.lock', '');
  await service.watch(root, true);
  expect(state.setup.targets[0]).toMatchObject({ id: 'dev', command: 'yarn run dev', type: 'web' });
  expect(terms.size).toBe(0);
  expect(await fs.readdir(root)).toEqual(expect.not.arrayContaining(['.agent-canvas']));
  await fs.mkdir(path.join(root, '.agent-canvas'));
  const text = config({ dev: terminal, test: null, local: open }, 'local');
  await write(RUN_FILE, text);
  await vi.waitFor(() => expect(state.setup.targets[0]?.id).toBe('local'));
  await fs.rename(path.join(root, 'yarn.lock'), path.join(root, 'pnpm-lock.yaml'));
  await write('package.json', JSON.stringify({ scripts: { dev: 'new command', start: 'vite', test: 'echo still removed', preview: 'vite preview' } }));
  await write('.env.example', 'STAGING_URL=http://localhost:8000\n');
  await vi.waitFor(() => expect(state.setup.targets.map(t => t.id)).toContain('staging-url'));
  expect(state.setup.targets).toEqual(expect.arrayContaining([
    { id: 'dev', ...terminal }, { id: 'preview', type: 'web', name: 'Preview', command: 'pnpm run preview' },
    { id: 'local', ...open },
  ]));
  expect(state.setup.targets.some(t => t.id === 'test')).toBe(false);
  expect(await fs.readFile(path.join(root, RUN_FILE), 'utf8')).toBe(text);
  await write('replacement', '{bad');
  await fs.rename(path.join(root, 'replacement'), path.join(root, RUN_FILE));
  await vi.waitFor(() => expect(state.setup.error).toBeTruthy());
  expect(state.setup.targets).toEqual([]);
  await service.action(root, { kind: 'save', previous: '{bad', text });
  expect(state.setup.defaultId).toBe('local');
  await expect(service.action(root, { kind: 'save', previous: '{bad', text: config({}) })).rejects.toThrow('changed on disk');
  await fs.unlink(path.join(root, RUN_FILE));
  await vi.waitFor(() => expect(state.setup.targets.some(t => t.id === 'test')).toBe(true));
  expect(terms.size).toBe(0);
});

it('launches a real loopback web command once, focuses it, stops the group and restarts in the project subfolder', async () => {
  await fs.mkdir(path.join(root, '.agent-canvas'));
  await fs.mkdir(path.join(root, 'app'));
  await write('app/serve.mjs', `import http from 'node:http'; const s=http.createServer((q,r)=>r.end('fixture'));
    s.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+s.address().port+'/')); `);
  await write(RUN_FILE, config({ local: { type: 'web', name: 'Local', command: 'node serve.mjs', cwd: 'app' }, env: open }));
  await service.watch(root, true);
  await Promise.all([act('start', 'local'), act('start', 'local')]);
  await vi.waitFor(() => expect(state.results[0]?.url).toMatch(/^http:\/\/127.0.0.1:/), { timeout: 5000 });
  const first = state.results[0]!;
  expect(await (await fetch(first.url!)).text()).toBe('fixture');
  await act('start', 'env');
  expect(state.selected).toBe('env');
  expect(state.results[1]).toMatchObject({ status: 'open', url: open.url });
  await act('start', 'local');
  expect(state.selected).toBe('local');
  expect(state.results[0]?.instance).toBe(first.instance);
  expect(terms.size).toBe(1);
  await service.action(root, { kind: 'stop', id: 'local' });
  expect(state.results[0]?.status).toBe('stopped');
  await expect(fetch(first.url!)).rejects.toThrow();
  await act('restart', 'local');
  expect(state.results.find(r => r.target.id === 'local')?.instance).not.toBe(first.instance);
  await service.close();
  expect(terms.size).toBe(0);
});

it('streams terminal failures, retries and picks up the successful exit', async () => {
  await service.watch(root, true);
  await service.action(root, { kind: 'save', previous: null, text: config({ check: {
    ...terminal, command: 'if test -f ready; then pwd; else echo "missing ready" >&2; exit 2; fi' } }) });
  service.output(root, true);
  await act('start', 'check');
  await vi.waitFor(() => expect(state.results[0]).toMatchObject({ status: 'failed', exit: 'exit 2' }));
  expect(state.output).toContain('missing ready');
  await write('ready', '');
  await act('restart', 'check');
  await vi.waitFor(() => expect(state.results[0]).toMatchObject({ status: 'finished', exit: 'exit 0' }));
  expect(state.output.trim()).toBe(root);
});

it('rejects stale or injected commands, escaped directories and unsafe URLs, and keeps unknown folders read-only', async () => {
  await expect(service.watch(path.dirname(root), true)).rejects.toThrow('not on the canvas');
  await service.watch(root, true);
  expect(state.setup.targets).toEqual([]);
  await write('server.js', '');
  await vi.waitFor(() => expect(state.setup.targets[0]).toMatchObject({ id: 'server.js', command: 'node server.js' }));
  const revision = state.setup.revision;
  await fs.mkdir(path.join(root, '.agent-canvas'));
  await write(RUN_FILE, config({ 'server.js': { ...terminal, command: 'echo changed' } }));
  await expect(service.action(root, { kind: 'start', id: 'server.js', revision })).rejects.toThrow('changed');
  await expect(service.action(root, { kind: 'start', id: 'server.js', revision, command: 'echo injected' })).rejects.toThrow();
  for (const bad of [{ ...open, command: 'pwd' }, { ...open, url: 'file:///tmp' }, { ...terminal, cwd: '../other' }]) {
    expect((await readSetup(root, config({ bad }))).error).toBeTruthy();
  }
  await fs.symlink(os.tmpdir(), path.join(root, 'outside'));
  await service.action(root, { kind: 'save', previous: config({ 'server.js': { ...terminal, command: 'echo changed' } }),
    text: config({ escaped: { ...terminal, cwd: 'outside' } }) });
  await expect(act('start', 'escaped')).rejects.toThrow('outside');
  expect(terms.size).toBe(0);
});
