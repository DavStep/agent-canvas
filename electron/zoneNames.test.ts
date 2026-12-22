import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { applyLayoutOp, ensureFolderZones } from '../shared/layoutOps.ts';
import type { Layout } from '../shared/types.ts';
import { session } from '../web/src/testSession.ts';
import { ZoneNames } from './zoneNames.ts';

const empty = (): Layout => ({ version: 1, assignments: {}, zones: [] });
async function fixtures() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zone-names-'));
  const root = (folder: string) => path.join(dir, folder);
  async function write(file: string, data: object) {
    await fs.mkdir(path.dirname(root(file)), { recursive: true });
    await fs.writeFile(root(file), JSON.stringify(data));
  }
  return { root, write, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}
const manifest = (id: string) => ({ id, version: '1.0.0', entry: 'index.ts' });

it('projects host, bundled and manifest plugin names without writing labels into layout or session data', async ({ onTestFinished }) => {
  const { root, write, cleanup } = await fixtures();
  onTestFinished(cleanup);
  await write('tonir-engine/tonir-ts/package.json', { name: 'tonir-studio' });
  await write('sample-editor/package.json', { name: 'sample-editor' });
  await write('sample-editor/tonir/install.mjs', {});
  await write('sample-editor/tonir/plugin.ts', {});
  await write('tonir-paper-shapes/paper-shapes/tonir.json', manifest('paper-shapes'));
  await write('tonir-swatches/tonir.json', manifest('swatches'));
  await write('tonir-demo-tools/tonir.json', manifest('demo-tools'));
  const folders = ['tonir-engine', 'sample-editor', 'tonir-paper-shapes', 'tonir-swatches', 'tonir-demo-tools'];
  const layout = ensureFolderZones(empty(), folders);
  layout.zones[0]!.path = root(folders[0]!);
  Object.assign(layout.zones[3]!, { icon: 'star', color: '#ABCDEF', x: 180, y: 40 });
  layout.slots = { 'folder:tonir-swatches': { columns: [['task']], earlier: [] } };
  layout.assignments.task = 'folder:tonir-swatches';
  const sessions = [session({ id: 'task', folder: 'tonir-swatches', cwd: root('tonir-swatches/.claude/worktrees/branch') })];
  const projects = [root('sample-editor'), root('tonir-paper-shapes'), root('tonir-demo-tools')];
  const saved = JSON.stringify({ layout, sessions });
  const reads = vi.spyOn(fs, 'lstat');
  onTestFinished(() => { reads.mockRestore(); });
  for (let launch = 0; launch < 2; launch++) {
    const names = new ZoneNames();
    await names.update({ layout, sessions }, projects);
    const shown = names.display(layout);
    expect(shown.zones.map(z => z.name)).toEqual(['Tonir Studio', 'Tonir Studio: Sample Editor',
      'Tonir Studio: Paper Shapes', 'Tonir Studio: Swatches', 'Tonir Studio: Demo Tools']);
    expect({ ...shown, zones: shown.zones.map(z => ({ ...z, name: z.folder })) }).toEqual(layout);
    expect(JSON.stringify({ layout, sessions })).toBe(saved);
    reads.mockClear();
    expect(await names.update({ layout, sessions }, projects)).toBe(false);
    expect(reads).not.toHaveBeenCalled();
    const edit = { type: 'editZone', id: 'folder:tonir-swatches', name: 'Tonir Studio: Swatches', color: '#ABCDEF', icon: 'star' } as const;
    expect(applyLayoutOp(layout, names.forSave(edit))).toEqual(layout);
    expect(names.forSave({ ...edit, name: 'Local name' })).toEqual({ ...edit, name: 'Local name' });
    const renamed = applyLayoutOp(layout, { type: 'renameZone', id: 'folder:tonir-swatches', name: 'Shader lab' });
    expect(names.display(renamed).zones[3]!.name).toBe('Shader lab');
    await names.update({ layout: renamed, sessions }, projects);
    expect(names.display(renamed).zones[3]!.name).toBe('Shader lab');
  }
});

it('leaves unconfirmed, custom, conflicting and rebound zones alone', async ({ onTestFinished }) => {
  const { root, write, cleanup } = await fixtures();
  onTestFinished(cleanup);
  await write('tonir-engine/tonir-ts/package.json', { name: 'unrelated' });
  await write('tonir-paper-shapes/tonir.json', manifest('swatches'));
  await write('other/tonir/plugin.ts', {});
  await write('game/plugins/trees/tonir.json', manifest('trees'));
  await write('tonir-swatches/tonir.json', manifest('swatches'));
  await write('tonir-custom/tonir.json', manifest('custom'));
  const folders = ['tonir-engine', 'tonir-paper-shapes', 'other', 'game', 'tonir-custom', 'tonir-swatches'];
  const layout = ensureFolderZones(empty(), folders);
  layout.zones[4]!.name = 'Chosen name';
  layout.zones.push({ ...layout.zones[0]!, id: 'custom:1', name: 'tonir-swatches', kind: 'custom', folder: null });
  const board = { layout, sessions: [] };
  const names = new ZoneNames();
  const projects = folders.map(root);
  const pending = names.update(board, projects);
  await names.update(board, [...projects, root('second/tonir-swatches')]);
  await pending;
  expect(names.display(layout)).toBe(layout);
  await names.update(board, projects);
  expect(names.display(layout).zones[5]!.name).toBe('Tonir Studio: Swatches');
  await names.update(board, [root('second/tonir-swatches')]);
  expect(names.display(layout)).toBe(layout);
});
