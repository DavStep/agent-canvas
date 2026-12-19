import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { ZONE_ICONS } from '../shared/zoneAppearance.ts';
import type { Layout } from '../shared/types.ts';
import { applyLayoutOp } from './layoutOps.ts';
import { isLayout, loadJson, saveJsonAtomic } from './persist.ts';
import { importZoneIcons } from './zoneIcons.ts';

const zone = { id: 'a', kind: 'folder', folder: 'test', name: 'Test', hueIndex: 2, x: 100, y: 20 } as const;
const layout: Layout = {
  version: 1, assignments: { one: 'a' }, slots: {},
  zones: [zone, { ...zone, id: 'b', icon: 'star', color: '#123abc' },
    { ...zone, id: 'hidden', hiddenAt: 1 }, { ...zone, id: 'custom', kind: 'custom', folder: null },
    { ...zone, id: 'changed', icon: 'bolt' }],
};

it('round trips every icon through the editor and layout validator, including legacy choices', () => {
  expect(new Set(ZONE_ICONS).size).toBe(ZONE_ICONS.length);
  for (const icon of ZONE_ICONS) {
    const next = applyLayoutOp(layout, { type: 'editZone', id: 'a', name: 'Test', icon, color: '#123abc' });
    expect(next.zones[0]?.icon).toBe(icon);
    expect(isLayout(JSON.parse(JSON.stringify(next)))).toBe(true);
  }
});

it('consumes a local import once, preserves manual edits, and rolls back just applied icons', async ({ onTestFinished }) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zone-icons-'));
  onTestFinished(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'layout.json');
  const pending = path.join(dir, 'zone-icons.pending.json');
  await saveJsonAtomic(file, layout);
  const read = () => loadJson<Layout>(file, { version: 1, zones: [], assignments: {} }, isLayout);
  const start = async () => importZoneIcons(file, await read());
  expect(await start()).toEqual(layout);
  const changes = ['a', 'hidden', 'missing', 'custom', 'changed'].map(id => ({ id, from: null, to: 'castle' }));
  await saveJsonAtomic(pending, [...changes, { id: 'b', from: 'star', to: 'gauge' }]);
  const updated = await start();
  expect(updated).toEqual({ ...layout, zones: [{ ...zone, icon: 'castle' }, { ...layout.zones[1], icon: 'gauge' }, ...layout.zones.slice(2)] });
  expect(await read()).toEqual(updated);
  const undo = (await fs.readdir(dir)).find(f => f.endsWith('.undo.json'))!;
  const edited = applyLayoutOp(updated, { type: 'editZone', id: 'b', icon: 'star', color: '#123abc', name: 'Test' });
  await saveJsonAtomic(file, edited);
  expect(await start()).toEqual(edited);
  const manual = applyLayoutOp(edited, { type: 'editZone', id: 'b', icon: 'bolt', color: '#123abc', name: 'Test' });
  await saveJsonAtomic(file, manual);
  await fs.copyFile(path.join(dir, undo), pending);
  const expected = { ...layout, zones: [zone, manual.zones[1]!, ...layout.zones.slice(2)] };
  expect(await start()).toStrictEqual(expected);
  expect(await read()).toStrictEqual(expected);
});

it('rejects an entire invalid or ambiguous import', async ({ onTestFinished }) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zone-icons-'));
  onTestFinished(() => fs.rm(dir, { recursive: true, force: true }));
  const first = { id: 'a', from: null, to: 'castle' };
  for (const bad of [first, { id: 'b', from: 'star', to: 'unknown' }]) {
    await saveJsonAtomic(path.join(dir, 'zone-icons.pending.json'), [first, bad]);
    expect(await importZoneIcons(path.join(dir, 'layout.json'), layout)).toBe(layout);
  }
});
