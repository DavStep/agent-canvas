import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { applyLayoutOp, ensureFolderZones } from '../shared/layoutOps.ts';
import type { Layout } from '../shared/types.ts';
import { session } from '../web/src/testSession.ts';
import { isLayout } from '../server/persist.ts';
import { SessionsFile } from '../server/sessionsFile.ts';
import { folderChoices } from '../web/src/newSession/form.ts';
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
    const labels = ['Tonir Studio', 'Tonir Studio: Sample Editor',
      'Tonir Studio: Paper Shapes', 'Tonir Studio: Swatches', 'Tonir Studio: Demo Tools'];
    expect(shown).toEqual({ ...layout, zones: layout.zones.map((zone, i) => ({
      ...zone, name: labels[i], color: zone.color ?? '#ff943d', icon: zone.icon ?? 'tonir',
    })) });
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

// Prior layouts mixed canonical and middle-dot names. The old label logic skipped
// all four because none of the names were bare folder slugs.
it('projects saved aliases and placeholder artwork on every launch without migrating the registry or layout', async ({ onTestFinished }) => {
  const { root, write, cleanup } = await fixtures();
  onTestFinished(cleanup);
  const orange = '#ff943d';
  const folders = ['sample-editor', 'tonir-engine', 'tonir-paper-shapes', 'tonir-swatches'];
  const ids = folders.map(f => 'folder:' + f);
  const registry = folders.map((folder, i) => ({ folder: root(folder), connection: 'codex-login', id: 'chat-' + i }));
  await write('sessions.json', { version: 1, started: [], settings: {}, projects: registry });
  const layout = ensureFolderZones(empty(), folders);
  const expected = ['Tonir Studio: Sample Editor', 'Tonir Studio', 'Tonir Studio: Paper Shapes', 'Tonir Studio: Swatches'];
  layout.zones.forEach((z, i) => Object.assign(z, {
    path: registry[i]!.folder, hueIndex: 6, x: i * 800, y: 20,
    name: i < 2 ? expected[i] : expected[i]!.replace(': ', ' · '),
    ...(i < 2 && { color: orange, icon: i === 0 ? 'folder' : 'anvil' }),
  }));
  layout.assignments.task = ids[3]!;
  layout.slots = { [ids[3]!]: { columns: [['task']], earlier: [] } };
  const stored = JSON.stringify(layout);
  for (let launch = 0; launch < 2; launch++) {
    const file = await SessionsFile.load(root('sessions.json'));
    const projects = file.projectChats();
    const raw: Layout = JSON.parse(stored);
    const names = new ZoneNames();
    await names.update({ layout: raw, sessions: [] }, Object.keys(projects));
    const shown = names.display(raw);
    expect(isLayout(shown)).toBe(true);
    expect(shown).toEqual({ ...raw, zones: raw.zones.map((zone, i) => ({ ...zone, name: expected[i], color: orange, icon: 'tonir' })) });
    expect(folderChoices([], shown).slice(0, 4).map(c => [c.path, c.label, c.icon, c.color])).toEqual(
      registry.map((r, i) => [r.folder, expected[i], 'tonir', orange]));
    expect(JSON.stringify(raw)).toBe(stored);
    expect(file.projectChats()).toEqual(Object.fromEntries(registry.map(r => [r.folder, r.id])));
    for (const [i, icon] of (['folder', 'anvil', 'square', 'bolt'] as const).entries()) {
      const edit = names.forSave({ type: 'editZone', id: ids[i]!, icon,
        color: '#654321', name: expected[i]! });
      const changed: Layout = JSON.parse(JSON.stringify(applyLayoutOp(raw, edit)));
      expect(isLayout(changed)).toBe(true);
      expect(changed.zones[i]!.name).toBe(raw.zones[i]!.name);
      const next = new ZoneNames();
      await next.update({ layout: changed, sessions: [] }, Object.keys(projects));
      expect(next.display(changed).zones[i]).toMatchObject({ name: expected[i], icon, color: '#654321' });
    }
    const picked = applyLayoutOp(raw, names.forSave({ type: 'setZoneIcon', id: ids[2]!, icon: 'square' }));
    expect(names.display(picked).zones[2]!.icon).toBe('square');
    expect(isLayout({ ...picked, zones: [{ ...picked.zones[2], iconChosen: 'true' }] })).toBe(false);
  }
});

it('matches the full bound alias and keeps custom names, custom artwork and existing colors', async () => {
  const folders = ['tonir-engine', 'tonir-samples', 'tonir-palette', 'tonir-other', 'unrelated'];
  const layout = ensureFolderZones(empty(), folders);
  Object.assign(layout.zones[0]!, { name: 'Engine lab' });
  Object.assign(layout.zones[1]!, { name: 'Tonir Studio · Samples', icon: 'star', color: '#123456' });
  Object.assign(layout.zones[2]!, { name: 'Tonir Studio · Palette', color: '#334455', icon: 'square' });
  Object.assign(layout.zones[3]!, { name: 'Tonir Studio · Other experiments' });
  Object.assign(layout.zones[4]!, { name: 'Tonir Studio · Samples' });
  const names = new ZoneNames();
  await names.update({ layout, sessions: [] }, folders.map(f => '/fixture/' + f));
  const shown = names.display(layout);
  for (const i of [0, 3, 4]) expect(shown.zones[i]).toBe(layout.zones[i]);
  expect(shown.zones[1]).toMatchObject({ name: 'Tonir Studio: Samples', icon: 'star', color: '#123456' });
  expect(shown.zones[2]).toMatchObject({ name: 'Tonir Studio: Palette', icon: 'tonir', color: '#334455' });
});
