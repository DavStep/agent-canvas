import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { createMindBoards } from './mindBoards.ts';
import { mindBoardSources } from './mindBoardSources.ts';
import { mediaUrl, type MindPatch } from '../shared/mindBoards.ts';
import { projectProfile, type ProjectActions } from '../server/agent/project.ts';
import type { CanvasApi } from '../server/agent/tools.ts';

const tmp: string[] = [];
afterEach(async () => { for (const dir of tmp.splice(0)) await fs.rm(dir, { recursive: true, force: true }); });
async function setup() {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mind-boards-')));
  tmp.push(dir);
  const root = path.join(dir, 'project'), other = path.join(dir, 'other'), attachmentDir = path.join(dir, 'attachments');
  for (const d of [root, other, attachmentDir]) await fs.mkdir(d);
  const clip = path.resolve('fixtures/media/preview.webm'), picture = path.join(attachmentDir, 'map.png');
  await fs.copyFile(path.resolve('build/icon.png'), picture);
  const sources = mindBoardSources({ attachmentDir, grantsDir: path.join(dir, 'grants'),
    cwd: session => session === 'here' ? root : other, runs: () => [],
    artifactFile: async (_session, media) => media === 'clip' ? { file: clip } : null,
    artifactList: async () => [{ id: 'clip', name: 'Recording', kind: 'video' }] });
  const opts = { dataDir: path.join(dir, 'boards'), roots: () => [root, other], pick: async () => [picture, clip],
    attachment: sources.attachment, artifact: sources.artifact,
    fetchFile: async (url: string, init: RequestInit) => {
      const bytes = await fs.readFile(fileURLToPath(url));
      return new Response(new Uint8Array(bytes.subarray(0, 12)), { status: new Headers(init.headers).has('range') ? 206 : 200 });
    } };
  const boards = createMindBoards(opts);
  const profile = projectProfile({ folder: root, connection: 'claude-api' },
    { mindBoards: boards, boardArtifacts: sources.list } as unknown as ProjectActions);
  const call = async (name: string, args: Record<string, unknown>) => profile.tools.find(t => t.name === name)!.handler({} as CanvasApi, args);
  return { root, other, opts, boards, call, picture, sources, dir };
}

it('runs a mixed-media project tool batch, safely replays it and merges concurrent owner edits across a restart', async () => {
  const { root, other, opts, boards, call, picture, sources } = await setup();
  await sources.grant(root, [{ path: picture }]);
  expect(JSON.parse((await call('read_mind_board', { session: 'here' })).text)[0].media).toBe('clip');
  const patch: MindPatch = { id: 'research', name: 'Trail notes', nodes: [
    { id: 'idea', text: 'Walk here' }, { id: 'map', source: { attachment: picture } },
    { id: 'video', source: { session: 'here', media: 'clip' } },
  ], connect: [{ from: 'idea', to: 'map' }, { from: 'map', to: 'video' }] };
  expect((await call('upsert_mind_board', patch)).isError).toBe(false);
  const first = await boards.read(root, patch.id);
  expect(first.nodes.map(n => [n.x, n.y])).toEqual([[32, 36], [328, 36], [624, 36]]);
  await boards.update(root, { id: patch.id, nodes: [{ id: 'map', x: 191 }, { id: 'owner', text: 'Keep this' }] });
  expect((await call('upsert_mind_board', patch)).isError).toBe(false);
  await Promise.all([
    boards.update(root, { id: patch.id, nodes: [{ id: 'idea', text: 'Review' }] }),
    boards.update(root, { id: patch.id, nodes: [{ id: 'idea', y: 250 }] }),
  ]);
  const reopened = await createMindBoards(opts).read(root, patch.id);
  expect(reopened.nodes).toHaveLength(4);
  expect(reopened.nodes[0]).toMatchObject({ text: 'Review', y: 250 });
  expect(reopened.nodes[1]).toMatchObject({ x: 191, asset: first.nodes[1]!.asset });
  expect(reopened.connections).toHaveLength(2);
  expect(await boards.list(other)).toEqual([]);
  await fs.unlink(picture);
  const image = mediaUrl(root, patch.id, reopened.nodes[1]!.asset!);
  const video = mediaUrl(root, patch.id, reopened.nodes[2]!.asset!);
  expect((await boards.serve(new Request(image))).headers.get('content-type')).toBe('image/png');
  expect((await boards.serve(new Request(video, { headers: { Range: 'bytes=0-11' } }))).status).toBe(206);
  await boards.update(root, { id: patch.id, disconnect: [{ from: 'map', to: 'idea' }] });
  const removed = await boards.update(root, { id: patch.id, removeNodes: ['map'] });
  expect(removed.connections).toEqual([]);
  expect(removed.nodes.map(n => n.id)).toEqual(['idea', 'video', 'owner']);
  expect((await boards.serve(new Request(image))).status).toBe(404);
  const read = JSON.parse((await call('read_mind_board', { id: 'research' })).text);
  expect(read).toMatchObject({ ...removed, undo: { summary: 'Remove “map”', by: 'owner' } });
  expect(read.outline[0]).toBe('idea: text “Review” at 32,250 size 244×132');
  expect(removed.version).toBe(1);
});

it('owner file selection writes the same board format; invalid batches and cross-project references leave it intact', async () => {
  const { root, other, boards, call, picture, sources, dir } = await setup();
  await boards.update(root, { id: 'one', name: 'Owner board', nodes: [{ id: 'a', text: 'First' }] });
  const picked = await boards.pick(root, 'one');
  expect(picked.nodes.slice(1).map(n => n.asset?.split('.').pop())).toEqual(['png', 'webm']);
  await sources.grant(other, [{ path: picture }]);
  await fs.symlink(picture, path.join(root, 'outside.png'));
  for (const source of [{ attachment: picture }, { session: 'elsewhere', media: 'clip' }, { projectFile: 'outside.png' },
    { projectFile: '../attachments/map.png' }, { projectFile: picture }, { asset: 'f'.repeat(64) + '.png' }]) {
    expect((await call('upsert_mind_board', { id: 'one', name: 'Invalid', nodes: [{ id: 'bad', source }] })).isError).toBe(true);
  }
  await expect(boards.update(root, { id: 'one', removeNodes: ['a'], connect: [{ from: 'a', to: 'missing' }] })).rejects.toThrow();
  await expect(boards.update(dir, { id: 'new', name: 'Unscoped' })).rejects.toThrow();
  expect(await boards.read(root, 'one')).toEqual(picked);
  expect((await call('read_mind_board', { session: 'elsewhere' })).isError).toBe(true);
  const foreign = mediaUrl(other, 'one', picked.nodes[1]!.asset!);
  expect((await boards.serve(new Request(foreign))).status).toBe(404);
  await boards.remove(root, 'one');
  expect(await boards.list(root)).toEqual([]);
  expect((await boards.serve(new Request(mediaUrl(root, 'one', picked.nodes[1]!.asset!)))).status).toBe(404);
  expect(await fs.stat(picture)).toBeTruthy();
});
