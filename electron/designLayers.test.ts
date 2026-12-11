// Version 3 design boards against the real board store on disk: frames inside frames, auto layout,
// components and instances with overrides, variables with modes and their undo, and comments.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createMindBoards } from './mindBoards.ts';
import type { MindNode } from '../shared/mindBoards.ts';

const tmp: string[] = [];
afterEach(async () => { for (const dir of tmp.splice(0)) await fs.rm(dir, { recursive: true, force: true }); });

async function setup() {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'design-layers-')));
  tmp.push(dir);
  const root = path.join(dir, 'project');
  await fs.mkdir(root, { recursive: true });
  const boards = createMindBoards({ dataDir: path.join(dir, 'boards'), roots: () => [root], pick: async () => [],
    attachment: async () => null, artifact: async () => null, fetchFile: async () => new Response(null) });
  const node = async (id: string, board = 'b') => (await boards.read(root, board)).nodes.find(n => n.id === id) as MindNode;
  return { root, boards, node, dir };
}

it('lays out an auto-layout frame, hugs its content, fills, and reorders a moved child', async () => {
  const { root, boards, node } = await setup();
  const saved = await boards.update(root, { id: 'b', name: 'B', nodes: [
    { id: 'card', kind: 'frame', text: 'Card', x: 40, y: 40, layout: { mode: 'column', gap: 10, padding: 20 } },
    { id: 'title', parent: 'card', kind: 'text', text: 'Hello', font: { size: 20 } },
    { id: 'box', parent: 'card', kind: 'shape', shape: { type: 'rect', fill: '#ff0000' }, w: 100, h: 50 },
    { id: 'row', parent: 'card', kind: 'frame', layout: { mode: 'row', gap: 8 } },
    { id: 'a', parent: 'row', kind: 'shape', shape: { type: 'ellipse' }, w: 30, h: 30 },
    { id: 'b2', parent: 'row', kind: 'shape', shape: { type: 'rect' }, w: 40, h: 20 },
  ] });
  expect(saved.version).toBe(3);
  expect(await node('title')).toMatchObject({ x: 20, y: 20, order: 0 });
  const title = await node('title');
  expect(await node('box')).toMatchObject({ x: 20, y: 20 + 28 + 10, order: 1 });
  // The row hugs its two shapes: 30 + 8 + 40 wide, 30 tall; the second sits at x 38.
  expect(await node('row')).toMatchObject({ w: 78, h: 30, x: 20, y: 20 + 28 + 10 + 50 + 10 });
  expect(await node('b2')).toMatchObject({ x: 38, y: 0 });
  // The card hugs the widest child and every row, with its padding.
  const card = await node('card');
  expect(card.w).toBe(20 + Math.max(title.w ?? 0, 100, 78) + 20);
  expect(card.h).toBe(20 + 28 + 10 + 50 + 10 + 30 + 20);
  // A fixed width and a filling child: the child takes the free width.
  await boards.update(root, { id: 'b', nodes: [{ id: 'row', w: 200, sizing: { w: 'fixed' } }, { id: 'b2', sizing: { w: 'fill' } }] });
  expect(await node('b2')).toMatchObject({ w: 200 - 30 - 8, x: 38 });
  // Moving the box above the title puts it first.
  await boards.update(root, { id: 'b', nodes: [{ id: 'box', x: 20, y: 0 }] });
  expect((await node('box')).order).toBe(0);
  expect((await node('box')).y).toBe(20);
  // Undo puts the order back.
  await boards.undo(root, 'b');
  expect((await node('title')).order).toBe(0);
});

it('makes instances of a component, keeps overrides through component changes, hides and detaches', async () => {
  const { root, boards, node } = await setup();
  await boards.update(root, { id: 'b', name: 'B', nodes: [
    { id: 'btn', kind: 'frame', text: 'Button', component: { name: 'Button' }, layout: { mode: 'row', padding: 8 }, box: { fill: '#112233', radius: 6 } },
    { id: 'label', parent: 'btn', kind: 'text', text: 'Save' },
    { id: 'icon', parent: 'btn', kind: 'shape', shape: { type: 'ellipse' }, w: 12, h: 12 },
    { id: 'screen', kind: 'frame', text: 'Screen', x: 400, y: 0, layout: { mode: 'column', gap: 8, padding: 16 } },
    { id: 'ok', parent: 'screen', kind: 'frame', instanceOf: 'btn', text: 'OK button' },
  ] });
  expect(await node('ok-label')).toMatchObject({ parent: 'ok', from: 'label', text: 'Save' });
  expect(await node('ok')).toMatchObject({ box: { fill: '#112233' }, layout: { mode: 'row' } });
  // Editing a copy is an override on the instance.
  await boards.update(root, { id: 'b', nodes: [{ id: 'ok-label', text: 'OK' }] });
  expect((await node('ok')).overrides).toEqual({ label: { text: 'OK' } });
  expect((await node('ok-label')).text).toBe('OK');
  // The component changes: the instance follows except where it overrides.
  await boards.update(root, { id: 'b', nodes: [{ id: 'label', font: { weight: 700 } }, { id: 'btn', box: { fill: '#445566' } }, { id: 'badge', parent: 'btn', kind: 'text', text: '3' }] });
  expect(await node('ok-label')).toMatchObject({ text: 'OK', font: { weight: 700 } });
  expect((await node('ok')).box?.fill).toBe('#445566');
  expect(await node('ok-badge')).toMatchObject({ parent: 'ok', text: '3' });
  // Removing a copy hides it in the instance; removing it from the component removes it everywhere.
  await boards.update(root, { id: 'b', removeNodes: ['ok-icon'] });
  expect((await node('ok-icon')).hidden).toBe(true);
  await boards.update(root, { id: 'b', removeNodes: ['badge'] });
  expect(await node('ok-badge')).toBeUndefined();
  // An instance inside its own component is refused; a detached instance keeps its layers.
  await expect(boards.update(root, { id: 'b', nodes: [{ id: 'loop', parent: 'btn', kind: 'frame', instanceOf: 'btn' }] })).rejects.toThrow(/inside its own component/);
  await boards.update(root, { id: 'b', nodes: [{ id: 'ok', instanceOf: null }] });
  expect(await node('ok-label')).toMatchObject({ text: 'OK', parent: 'ok' });
  expect((await node('ok-label')).from).toBeUndefined();
  await boards.update(root, { id: 'b', nodes: [{ id: 'label', text: 'Changed' }] });
  expect((await node('ok-label')).text).toBe('OK');
});

it('nests frames, removes a frame with everything in it, and keeps variables with modes undoable', async () => {
  const { root, boards, node } = await setup();
  await boards.update(root, { id: 'b', name: 'B', nodes: [
    { id: 'outer', kind: 'frame', x: 10, y: 10, mode: 'Dark', box: { fill: '{surface}' } },
    { id: 'inner', kind: 'frame', parent: 'outer', x: 20, y: 20, w: 100, h: 100 },
    { id: 't', kind: 'text', parent: 'inner', text: 'x', font: { color: '{ink}' } },
  ], variables: { modes: ['Light', 'Dark'], set: { surface: { type: 'color', values: { Light: '#ffffff', Dark: '#111111' } }, ink: { type: 'color', values: { Light: '#000000', Dark: '#eeeeee' } } } } });
  const b = await boards.read(root, 'b');
  expect(b.variables?.modes).toEqual(['Light', 'Dark']);
  await boards.update(root, { id: 'b', variables: { set: { surface: { type: 'color', values: { Light: '#fafafa', Dark: '#000000' } } } } });
  expect((await boards.read(root, 'b')).undo?.summary).toBe('Change the variables');
  await boards.undo(root, 'b');
  expect((await boards.read(root, 'b')).variables?.vars.surface?.values.Light).toBe('#ffffff');
  await expect(boards.update(root, { id: 'b', nodes: [{ id: 'outer', parent: 't' }] })).rejects.toThrow();
  await boards.update(root, { id: 'b', removeNodes: ['outer'] });
  expect(await node('t')).toBeUndefined();
  await boards.undo(root, 'b');
  expect(await node('t')).toMatchObject({ parent: 'inner' });
  // A board with none of version 3's fields stays as it was.
  expect((await boards.update(root, { id: 'plain', name: 'Plain', nodes: [{ id: 'n', text: 'note' }] })).version).toBe(1);
});

it('keeps comment threads beside the board, out of its history', async () => {
  const { root, boards } = await setup();
  await boards.update(root, { id: 'b', name: 'B', nodes: [{ id: 'f', kind: 'frame' }] });
  let list = await boards.comment(root, 'b', { add: [{ text: 'Too dark?', node: 'f' }] }, 'owner');
  const first = list[0]!;
  expect(first).toMatchObject({ text: 'Too dark?', node: 'f', by: 'owner' });
  list = await boards.comment(root, 'b', { add: [{ text: 'Lightened it.', replyTo: first.id }], resolve: [first.id] }, 'agent');
  expect(list).toHaveLength(2);
  expect(list.find(c => c.id === first.id)?.resolved).toBe(true);
  expect((await boards.read(root, 'b')).undo?.summary).not.toMatch(/comment/i);
  await expect(boards.comment(root, 'b', { add: [{ text: 'x', node: 'missing' }] }, 'agent')).rejects.toThrow(/No layer/);
  list = await boards.comment(root, 'b', { remove: [first.id] }, 'owner');
  expect(list).toEqual([]);
});
