// Design sheets on mind boards, driven the way a connected orchestrator drives them: through the
// project profile's tools registered on the real in-process MCP server (agent.ts, sdk.ts), over an
// MCP client, against the real board store on disk.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, expect, it } from 'vitest';
import { createMindBoards } from './mindBoards.ts';
import { imageDims } from './imageDims.ts';
import { agentExtras } from '../server/agent/agent.ts';
import { projectProfile, type ProjectActions } from '../server/agent/project.ts';
import type { CanvasApi } from '../server/agent/tools.ts';
import type { BoardView, MindBoard } from '../shared/mindBoards.ts';

const tmp: string[] = [];
afterEach(async () => { for (const dir of tmp.splice(0)) await fs.rm(dir, { recursive: true, force: true }); });

async function setup() {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'design-boards-')));
  tmp.push(dir);
  const root = path.join(dir, 'project'), other = path.join(dir, 'other');
  for (const d of [root, other, path.join(root, 'shots')]) await fs.mkdir(d, { recursive: true });
  await fs.copyFile(path.resolve('build/icon.png'), path.join(root, 'shots/screen.png'));
  const changes: string[] = [];
  const opts = { dataDir: path.join(dir, 'boards'), roots: () => [root, other], pick: async () => [],
    attachment: async () => null, artifact: async () => null, fetchFile: async () => new Response(null),
    onChange: (c: { id: string; by: string }) => { changes.push(`${c.by}:${c.id}`); } };
  const boards = createMindBoards(opts);
  const profile = projectProfile({ folder: root, connection: 'claude-api' }, { mindBoards: boards } as unknown as ProjectActions);
  const extras = agentExtras({ cwd: path.join(dir, 'agent'), api: {} as CanvasApi })(root, profile)!;
  const server = (extras.mcpServers!.canvas as unknown as { instance: { connect(t: unknown): Promise<void> } }).instance;
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'test-orchestrator', version: '1.0.0' });
  await client.connect(a);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args }) as { content: { text: string }[]; isError?: boolean };
    if (r.isError) throw new Error(r.content[0]!.text);
    return JSON.parse(r.content[0]!.text) as BoardView & { outline: string[]; files: Record<string, string> };
  };
  return { dir, root, other, opts, boards, client, call, changes, allowed: extras.allowedTools! };
}

const sheet = {
  id: 'library-sheet', name: 'Board library',
  nodes: [
    { id: 'source', kind: 'frame', text: 'Source screenshot', x: 40, y: 40 },
    { id: 'screen', parent: 'source', text: 'Boards panel', source: { projectFile: 'shots/screen.png' }, x: 32, y: 54, w: 256 },
    { id: 'parts', kind: 'frame', text: 'Components', x: 40, y: 520, style: { preset: 'graphite' } },
    { id: 'new-board', parent: 'parts', text: 'New board', ui: { type: 'button', label: '＋ New board', tone: 'secondary', ref: 'web/src/mindBoards/MindBoards.tsx' } },
    { id: 'name-field', parent: 'parts', text: 'Board name', ui: { type: 'input', label: 'Board name', detail: 'Board name', ref: 'web/src/mindBoards/MindBoards.tsx' } },
    { id: 'tabs', parent: 'parts', text: 'Explorer tabs', ui: { type: 'tabs', items: ['Files', 'Git', 'Boards'], value: 2, ref: 'web/src/explorer/Explorer.tsx' } },
    { id: 'icon-region', parent: 'parts', text: 'Icon centre (region)', source: { asset: '' }, crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } },
  ],
  arrange: [{ frame: 'parts', columns: 2 }],
};

it('registers the board tools on the MCP server and builds, restyles, edits and undoes a component sheet', async () => {
  const { root, other, opts, boards, client, call, changes, allowed } = await setup();
  const names = (await client.listTools()).tools.map(t => t.name);
  expect(names).toEqual(expect.arrayContaining(['read_mind_board', 'upsert_mind_board', 'undo_mind_board']));
  expect(allowed).toContain('mcp__canvas__read_mind_board');
  expect(allowed).not.toContain('mcp__canvas__upsert_mind_board');

  // The screenshot first, so the region can name its copy.
  const first = await call('upsert_mind_board', { ...sheet, nodes: sheet.nodes.filter(n => n.id !== 'icon-region'), arrange: [] });
  const shot = first.nodes.find(n => n.id === 'screen')!;
  expect(shot.media).toEqual(imageDims(await fs.readFile(path.resolve('build/icon.png'))));
  const regioned = { ...sheet, nodes: sheet.nodes.map(n => n.id === 'icon-region' ? { ...n, source: { asset: shot.asset } } : n) };
  const built = await call('upsert_mind_board', regioned);
  expect(built.version).toBe(2);
  const parts = built.nodes.filter(n => n.parent === 'parts');
  expect(parts.map(n => [n.id, n.x, n.y])).toEqual([
    ['new-board', 32, 54], ['name-field', 404, 54], ['tabs', 32, 172], ['icon-region', 404, 172],
  ]);
  expect(built.nodes.find(n => n.id === 'parts')).toMatchObject({ w: 948 });

  // Retrying the identical batch changes nothing and adds no history.
  const again = await call('upsert_mind_board', regioned);
  expect(again.nodes).toEqual(built.nodes);
  expect(changes).toEqual(['agent:library-sheet', 'agent:library-sheet']);

  const read = await call('read_mind_board', { id: 'library-sheet' });
  expect(read.outline).toContain('  tabs: tabs (from web/src/explorer/Explorer.tsx) “Explorer tabs” at 72,692 size 340×40');
  expect(read.outline.find(l => l.startsWith('  icon-region'))).toContain('region of asset');
  expect(await fs.readFile(read.files[shot.asset!]!)).toEqual(await fs.readFile(path.resolve('build/icon.png')));

  // An owner move during the agent's work survives the variant and a retry of it.
  await boards.update(root, { id: 'library-sheet', nodes: [{ id: 'tabs', x: 40 }] });
  const variant = { id: 'library-sheet', variants: [{ from: 'parts', id: 'paper', style: { preset: 'paper' } }] };
  const styled = await call('upsert_mind_board', variant);
  const copy = styled.nodes.filter(n => n.parent === 'paper');
  expect(copy.map(n => n.id)).toEqual(['paper-new-board', 'paper-name-field', 'paper-tabs', 'paper-icon-region']);
  expect(copy.every(n => n.from && styled.nodes.some(s => s.id === n.from && s.parent === 'parts'))).toBe(true);
  expect(styled.nodes.find(n => n.id === 'paper')).toMatchObject({ kind: 'frame', from: 'parts', x: 1084, y: 520, style: { name: 'Paper', font: 'serif' }, text: 'Paper · Components' });
  expect(styled.nodes.find(n => n.id === 'tabs')!.x).toBe(40);
  await boards.update(root, { id: 'library-sheet', nodes: [{ id: 'paper-tabs', ui: { label: 'Owner label' } }] });
  await call('upsert_mind_board', { ...variant, variants: [{ ...variant.variants[0], style: { accent: '#335577' } }] });

  // Remove exactly one part from the variant; the source keeps its own.
  const removed = await call('upsert_mind_board', { id: 'library-sheet', removeNodes: ['paper-name-field'] });
  expect(removed.nodes.map(n => n.id)).not.toContain('paper-name-field');
  expect(removed.nodes.map(n => n.id)).toContain('name-field');
  expect(removed.nodes.find(n => n.id === 'paper')!.style).toMatchObject({ accent: '#335577', font: 'serif' });
  expect(removed.nodes.find(n => n.id === 'paper-tabs')!.ui).toMatchObject({ label: 'Owner label', type: 'tabs' });
  expect(removed.undo).toEqual({ summary: 'Remove “Board name”', by: 'agent' });

  // Undo restores exactly that part, from a fresh store reading the same files.
  const reopened = createMindBoards(opts);
  const undone = await reopened.undo(root, 'library-sheet');
  expect(undone.nodes.find(n => n.id === 'paper-name-field')).toEqual(styled.nodes.find(n => n.id === 'paper-name-field'));
  expect(undone.nodes.filter(n => n.parent === 'paper')).toHaveLength(4);
  expect(await boards.list(other)).toEqual([]);
  expect((await client.callTool({ name: 'read_mind_board', arguments: { id: 'missing' } })).isError).toBe(true);
});

it('refuses an invalid design batch whole and leaves the saved board as it was', async () => {
  const { root, boards, call, opts, dir } = await setup();
  await call('upsert_mind_board', { id: 'b', name: 'B', nodes: [{ id: 'f', kind: 'frame', text: 'F' }, { id: 't', text: 'note' }] });
  const saved = await boards.read(root, 'b');
  for (const bad of [
    { nodes: [{ id: 'x', parent: 't' }] },
    { nodes: [{ id: 'f', parent: 'f' }] },
    { nodes: [{ id: 'sh', kind: 'shape' }] },
    { nodes: [{ id: 'i', kind: 'frame', instanceOf: 'f' }] },
    { nodes: [{ id: 'c', crop: { x: 0, y: 0, w: 0.5, h: 0.5 } }] },
    { nodes: [{ id: 'c', crop: { x: 0.8, y: 0, w: 0.5, h: 0.5 }, source: { projectFile: 'shots/screen.png' } }] },
    { variants: [{ from: 't', id: 'v', style: { preset: 'candy' } }] },
    { variants: [{ from: 'f', id: 't', style: { preset: 'candy' } }] },
    { arrange: [{ frame: 't' }] },
    { nodes: [{ id: 'ok', text: 'fine' }, { id: 'u', ui: { type: 'button' }, source: { projectFile: 'shots/screen.png' } }] },
    { nodes: [{ id: 's', style: { accent: 'red' } }] },
  ]) await expect(call('upsert_mind_board', { id: 'b', ...bad }), JSON.stringify(bad)).rejects.toThrow();
  expect(await boards.read(root, 'b')).toEqual(saved);
  const copies = path.join(opts.dataDir, (await fs.readdir(opts.dataDir))[0]!, 'b');
  expect(await fs.readdir(copies).catch(() => [])).toEqual([]);
  // An older board (version 1, no design fields) still reads and stays version 1 through plain edits.
  const home = path.dirname(copies);
  const old: MindBoard = { version: 1, id: 'old', name: 'Old', nodes: [{ id: 'a', x: 1, y: 2, text: 'kept' }], connections: [] };
  await fs.writeFile(path.join(home, 'old.json'), JSON.stringify(old));
  expect(await boards.read(root, 'old')).toEqual(old);
  expect((await boards.update(root, { id: 'old', nodes: [{ id: 'a', text: 'edited' }] })).version).toBe(1);
  // A board this copy cannot read does not hide the others.
  await fs.writeFile(path.join(home, 'future.json'), JSON.stringify({ ...old, id: 'future', version: 9 }));
  expect((await boards.list(root)).map(b => b.id)).toEqual(['b', 'old']);
  expect(dir).toBeTruthy();
});

it('keeps pasted images with their size and takes the paste back in one undo', async () => {
  const { root, boards } = await setup();
  await boards.update(root, { id: 'p', name: 'Paste', nodes: [{ id: 'f', kind: 'frame', text: 'Frame' }] });
  const png = new Uint8Array(await fs.readFile(path.resolve('build/icon.png')));
  const pasted = await boards.importMedia(root, 'p', [{ name: 'Screenshot 1.png', data: png }, { name: '../evil/Shot.png', data: png }], { x: 10, y: 20, parent: 'f' });
  const added = pasted.nodes.filter(n => n.parent === 'f');
  expect(added.map(n => [n.text, n.x, n.y])).toEqual([['Screenshot 1.png', 10, 20], ['..evilShot.png', 42, 52]]);
  expect(added[0]!.media).toEqual(imageDims(png));
  expect(pasted.undo).toEqual({ summary: 'Add 2 nodes', by: 'owner' });
  await expect(boards.importMedia(root, 'p', [{ name: 'x.txt', data: new TextEncoder().encode('not an image') }])).rejects.toThrow(/supported/);
  expect((await boards.undo(root, 'p')).nodes.map(n => n.id)).toEqual(['f']);
  expect((await boards.undo(root, 'p')).nodes).toEqual([]);
  await expect(boards.undo(root, 'p')).rejects.toThrow(/Nothing to undo/);
});

it('keeps a board’s place on the canvas apart from the board: shown or hidden, its width, no history', async () => {
  const { root, other, boards, changes, opts } = await setup();
  await boards.update(root, { id: 't', name: 'Tiles', nodes: [{ id: 'a', text: 'one' }] });
  expect(await boards.list(root)).toEqual([{ id: 't', name: 'Tiles' }]);
  expect(await boards.setTile(root, 't', { width: 900 })).toEqual({ width: 900 });
  expect(await boards.setTile(root, 't', { shown: false })).toEqual({ width: 900, shown: false });
  expect(await boards.list(root)).toEqual([{ id: 't', name: 'Tiles', tile: { width: 900, shown: false } }]);
  expect(changes.slice(-2)).toEqual(['owner:t', 'owner:t']);
  // A tile change is not a board change: the board and its undo stay as they were.
  expect((await boards.read(root, 't')).undo).toEqual({ summary: 'Add “one”', by: 'owner' });
  expect((await boards.read(root, 't')).version).toBe(1);
  await expect(boards.setTile(root, 't', { width: 10 })).rejects.toThrow();
  await expect(boards.setTile(root, 'missing', { shown: true })).rejects.toThrow();
  expect(await boards.list(other)).toEqual([]);
  await boards.remove(root, 't');
  const home = path.join(opts.dataDir, (await fs.readdir(opts.dataDir))[0]!);
  expect((await fs.readdir(home)).filter(f => f.startsWith('t.'))).toEqual([]);
});
