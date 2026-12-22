import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { projectAssetSearch } from './projectAssets.ts';
import { projectProfile, type ProjectActions } from './project.ts';
import type { CanvasApi } from './tools.ts';
import { DesignMcpHub } from '../design/hub.ts';
import type { DesignHost } from '../design/tools.ts';

const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true }); });
const input = { project: 'Other Garden', query: 'bird' };
async function setup() {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ac-asset-')));
  dirs.push(dir);
  const root = path.join(dir, 'other-garden');
  await fs.mkdir(root);
  const roots = [root];
  const ask = vi.fn<Parameters<typeof projectAssetSearch>[1]>().mockResolvedValue('allow');
  const findAssets = projectAssetSearch(() => roots, ask);
  return { root, roots, ask, findAssets, dir };
}

it('requires fresh approval for each call and rejects ambiguous or changed destinations', async () => {
  const { root, roots, ask, dir, findAssets } = await setup();
  const lookup = () => findAssets('chat', dir, input);
  ask.mockResolvedValueOnce('deny').mockResolvedValueOnce('allowAlways');
  await expect(lookup()).rejects.toThrow('not approved');
  await expect(lookup()).rejects.toThrow('not approved');
  expect(ask).toHaveBeenLastCalledWith('chat', expect.objectContaining({ alwaysLabel: null, detail: expect.stringContaining(root) }));
  roots.push(path.join(dir, 'second', 'other-garden'));
  await expect(lookup()).rejects.toThrow('unique');
  roots.pop();
  await expect(findAssets('chat', dir, { ...input, project: '../other-garden' })).rejects.toThrow();
  expect(ask).toHaveBeenCalledTimes(2);
  ask.mockImplementationOnce(async () => { roots.pop(); return 'allow'; });
  await expect(lookup()).rejects.toThrow('changed');
});

it('shares the same relative names through the project and work-chat tools without reading file bodies', async () => {
  const { root, ask, dir, findAssets } = await setup();
  execFileSync('/usr/bin/git', ['init', '-q'], { cwd: root });
  await fs.mkdir(path.join(root, 'assets'));
  for (const f of ['bird.png', 'bird.txt', '.bird.png', 'bird.json', 'assets/bird.json', 'unrelated.png']) {
    await fs.writeFile(path.join(root, f), 'private body');
  }
  await fs.symlink('bird.png', path.join(root, 'bird-link.png'));
  execFileSync('/usr/bin/git', ['add', '--', '.'], { cwd: root });
  await fs.writeFile(path.join(root, 'bird-untracked.png'), 'other');
  const profile = projectProfile({ id: 'origin', folder: dir, connection: 'codex-login' }, { findAssets } as ProjectActions);
  const tool = profile.tools.find(t => t.name === 'find_project_assets')!;
  const api = { background: {
    activeProject: (id: string, folder: string) => id === 'origin' && folder === dir,
    snapshot: () => ({ layout: {} }),
  } } as unknown as CanvasApi;
  const answer = await tool.handler(api, { ...input, project: 'OtherGarden' });
  expect(answer.isError).toBe(false);
  expect(JSON.parse(answer.text).paths).toEqual(['assets/bird.json', 'bird.png']);
  expect(answer.text).not.toContain('private body');
  const hub = new DesignMcpHub({ root: async () => dir, findAssets } as unknown as DesignHost);
  try {
    const worker = await hub.call({ cwd: dir, id: () => 'worker', provider: 'codex' }, tool.name, input);
    expect(JSON.parse(worker.text).paths).toEqual(JSON.parse(answer.text).paths);
    expect(ask.mock.calls.map(a => a[0])).toEqual(['origin', 'codex:worker']);
  } finally { hub.close(); }
});

it('refuses the current project and bounds a broad approved search', async () => {
  const { root, dir, ask, findAssets } = await setup();
  await expect(findAssets('chat', root, input)).rejects.toThrow('another project');
  expect(ask).not.toHaveBeenCalled();
  execFileSync('/usr/bin/git', ['init', '-q'], { cwd: root });
  for (let i = 0; i < 51; i++) await fs.writeFile(path.join(root, 'bird-' + i + '.png'), '');
  execFileSync('/usr/bin/git', ['add', '--', '.'], { cwd: root });
  const result = JSON.parse(await findAssets('chat', dir, input));
  expect(result.paths).toHaveLength(50);
  expect(result.truncated).toBe(true);
});
