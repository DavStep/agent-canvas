import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RUN_FILE, type ProjectRunState } from '../shared/projectRun.ts';
import { Terminals } from '../server/engines/acp/terminals.ts';
import { ProjectRuns } from './projectRuns.ts';
import { availablePort, bindFailurePort, portPlan } from './projectRunPorts.ts';
import { readSetup, targetPort } from './projectRunConfig.ts';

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

// Each fixture receives its own ephemeral loopback port. Closing the IPC channel
// lets that fixture exit normally, including when an assertion fails.
async function fixture(cwd: string, port = 0) {
  const child = spawn(process.execPath, ['-e', `
    const server = require('node:http').createServer((_, res) => res.end('existing fixture'));
    server.listen(${port}, '127.0.0.1', () => process.send(server.address().port));
    process.on('disconnect', () => { server.close(); server.closeAllConnections(); });
  `], { cwd, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const exited = once(child, 'exit');
  const [listening] = await Promise.race([once(child, 'message'), exited.then(() => { throw new Error('Fixture failed to listen'); })]);
  return { port: Number(listening), pid: child.pid, close: async () => { child.disconnect(); await exited; } };
}
async function setTargets(targets: object) {
  await fs.mkdir(path.join(root, '.agent-canvas'));
  await write(RUN_FILE, config(targets));
  await service.watch(root, true);
}
const resolvePort = (kind: 'openAnyway' | 'anotherPort') => service.action(root, {
  kind, id: state.selected, revision: state.setup.revision, instance: state.results[0]?.instance,
});

it('attaches to an inferred strict Vite preview without spawning and leaves the fixture running after shutdown', async () => {
  const server = await fixture(root);
  try {
    await write('package.json', JSON.stringify({ scripts: { preview: `vite preview --host 127.0.0.1 --port ${server.port} --strictPort` } }));
    await service.watch(root, true);
    await act('start', 'preview');
    const result = state.results[0]!;
    expect(result).toMatchObject({ status: 'running', listener: { port: server.port, pid: server.pid, sameProject: true }, canChangePort: false });
    expect(terms.size).toBe(0);
    await act('start', 'preview');
    expect(state.results[0]?.instance).toBe(result.instance);
    await service.action(root, { kind: 'stop', id: 'preview' });
    await service.close();
    expect(await (await fetch(result.url!)).text()).toBe('existing fixture');
  } finally { await server.close(); }
});
it('keeps a foreign listener closed until Open anyway and refuses another port for strict targets', async () => {
  const server = await fixture(os.tmpdir());
  try {
    const url = `http://127.0.0.1:${server.port}/dashboard`;
    await setTargets({ dev: { type: 'web', name: 'Local', command: 'vite --strictPort', url } });
    await act('start', 'dev');
    expect(state.results[0]).toMatchObject({ status: 'conflict', listener: { pid: server.pid, sameProject: false }, canChangePort: false });
    expect(state.results[0]?.url).toBeUndefined();
    await expect(resolvePort('anotherPort')).rejects.toThrow('requires');
    await resolvePort('openAnyway');
    expect(state.results[0]).toMatchObject({ status: 'open', url });
    expect(terms.size).toBe(0);
  } finally { await server.close(); }
});
it('runs a configurable target on a fresh port and stops only that new server', async () => {
  const server = await fixture(os.tmpdir());
  try {
    await write('serve.mjs', `import http from 'node:http'; http.createServer((_,r)=>r.end('new fixture')).listen(Number(process.argv.at(-1)), '127.0.0.1');`);
    await setTargets({ dev: { type: 'web', name: 'Dev', command: `node serve.mjs --port ${server.port}`, url: `http://127.0.0.1:${server.port}/page` } });
    await act('start', 'dev');
    expect(state.results[0]?.canChangePort).toBe(true);
    expect(terms.size).toBe(0);
    await resolvePort('anotherPort');
    await vi.waitFor(() => expect(state.results[0]?.url).toBeTruthy(), { timeout: 5000 });
    const address = new URL(state.results[0]!.url!);
    expect(Number(address.port)).not.toBe(server.port);
    expect(address.pathname).toBe('/page');
    await vi.waitFor(async () => expect(await (await fetch(address)).text()).toBe('new fixture'));
    await service.action(root, { kind: 'stop', id: 'dev' });
    expect(await (await fetch(`http://127.0.0.1:${server.port}`)).text()).toBe('existing fixture');
  } finally { await server.close(); }
});
it.each([true, false])('reconciles a real EADDRINUSE after preflight (same project: %s), discarding the failed terminal and stack', async sameProject => {
  const port = await availablePort();
  await write('late.mjs', `import http from 'node:http'; import fs from 'node:fs';
    const timer = setInterval(() => { if (fs.existsSync('bind-now')) {
      clearInterval(timer); http.createServer().listen(Number(process.argv.at(-1)), '127.0.0.1');
    } }, 10);`);
  await setTargets({ dev: { type: 'web', name: 'Dev', command: `node late.mjs --port ${port}` } });
  service.output(root, true);
  await act('start', 'dev');
  expect(terms.size).toBe(1);
  const server = await fixture(sameProject ? root : os.tmpdir(), port);
  try {
    await write('bind-now', '');
    await vi.waitFor(() => expect(state.results[0]).toMatchObject({ status: sameProject ? 'running' : 'conflict', listener: { sameProject, pid: server.pid } }), { timeout: 5000 });
    expect(state.output).toBe('');
    expect(state.results[0]?.exit).toBeUndefined();
    expect(terms.size).toBe(0);
    if (!sameProject) {
      expect(state.results[0]?.url).toBeUndefined();
      await resolvePort('openAnyway');
    }
    expect(await (await fetch(state.results[0]!.url!)).text()).toBe('existing fixture');
  } finally { await server.close(); }
});
it('reads Vite busy-port diagnostics and forwards an alternate port through the package runner', () => {
  expect(bindFailurePort('Error: Port 54321 is already in use')).toBe(54321);
  const t = { id: 'dev', type: 'web', name: 'Dev', command: 'npm run dev' } as const;
  expect(portPlan(t, 'vite --port=54321')?.otherPort?.(54322)).toBe('npm run dev -- --port 54322');
  expect(portPlan(t, 'vite preview --port 54321 --strictPort')?.otherPort).toBeUndefined();
});

it('resolves the package script in the configured working directory and infers plain Vite defaults only without a config', async () => {
  const cwd = path.join(root, 'web');
  await fs.mkdir(cwd);
  await write('web/package.json', JSON.stringify({ scripts: { dev: 'vite --port 51234', preview: 'vite preview' } }));
  const target = { id: 'web', type: 'web', name: 'Local', cwd: 'web', command: 'pnpm run dev' } as const;
  expect((await targetPort(cwd, target))?.url).toBe('http://localhost:51234/');
  const preview = { ...target, command: 'pnpm run preview' };
  expect((await targetPort(cwd, preview))?.url).toBe('http://localhost:4173/');
  await write('web/vite.config.ts', 'throw new Error("must never be executed by discovery")');
  expect(await targetPort(cwd, preview)).toBeUndefined();
});

it('forwards the alternate port through npm to a real Vite preview without editing the script', async () => {
  const server = await fixture(os.tmpdir());
  try {
    const manifest = JSON.stringify({ scripts: { preview: `vite preview --host 127.0.0.1 --port ${server.port}` } });
    await write('package.json', manifest);
    await fs.symlink(path.resolve(import.meta.dirname, '../node_modules'), path.join(root, 'node_modules'));
    await fs.mkdir(path.join(root, 'dist'));
    await write('dist/index.html', 'Vite alternate fixture');
    await service.watch(root, true);
    await act('start', 'preview');
    expect(state.results[0]).toMatchObject({ status: 'conflict', canChangePort: true });
    expect(terms.size).toBe(0);
    await resolvePort('anotherPort');
    await vi.waitFor(async () => {
      const url = new URL(state.results[0]!.url!);
      expect(Number(url.port)).not.toBe(server.port);
      expect(await (await fetch(url)).text()).toBe('Vite alternate fixture');
    }, { timeout: 8000 });
    await service.action(root, { kind: 'stop', id: 'preview' });
    expect(await fs.readFile(path.join(root, 'package.json'), 'utf8')).toBe(manifest);
    expect(await (await fetch(`http://127.0.0.1:${server.port}`)).text()).toBe('existing fixture');
  } finally { await server.close(); }
}, 12000);

it('infers a mobile framework and gives an explicit Run device precedence', async () => {
  await write('package.json', JSON.stringify({ scripts: { dev: 'expo start --web' } }));
  await write('app.json', JSON.stringify({expo:{name:'Fixture'}}));
  expect((await readSetup(root)).targets[0]).toMatchObject({type:'web', device:'phone'});
  await fs.unlink(path.join(root,'app.json'));
  await write('capacitor.config.ts','throw Error("configuration must never execute during inference")');
  expect((await readSetup(root)).targets[0]?.device).toBe('phone');
  await setTargets({ dev: {type:'web',name:'Website',command:'npm run dev',device:'desktop'} });
  expect(state.setup.targets[0]?.device).toBe('desktop');
  expect((await readSetup(root, config({ web:{...open,device:'bad'} }))).error).toBeTruthy();
});

it('reads live preview status without returning secrets, watching, selecting or restarting', async () => {
  expect(service.status(root)).toBeUndefined();
  await fs.mkdir(path.join(root, '.agent-canvas'));
  await write(RUN_FILE, config({ a: { ...open, url: open.url + '/?key=private' }, b: open }));
  await service.watch(root, true);
  await act('start', 'a');
  await act('start', 'b');
  const prior = structuredClone(state);
  const result = [
    { id: 'a', type: 'url', status: 'open', hasAddress: true, selected: false },
    { id: 'b', type: 'url', status: 'open', hasAddress: true, selected: true },
  ];
  expect(service.status(root)).toEqual(result);
  expect(service.status(root)).toEqual(result);
  expect(state).toEqual(prior);
  expect(terms.size).toBe(0);
});
