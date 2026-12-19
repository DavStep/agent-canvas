// Optional local import. Only the live layout's writer may apply it, before the Store starts.
// A change must still match the original icon (null means the implicit square).
import { rename } from 'node:fs/promises';
import path from 'node:path';
import type { Layout } from '../shared/types.ts';
import { isZoneIcon, type ZoneIcon } from '../shared/zoneAppearance.ts';
import { loadJson, saveJsonAtomic } from './persist.ts';

interface Change { id: string; from: ZoneIcon | null; to: ZoneIcon | null }

function validChanges(value: unknown): value is Change[] {
  return Array.isArray(value) && value.every(c => c && typeof c.id === 'string'
    && (c.from === null || isZoneIcon(c.from)) && (c.to === null || isZoneIcon(c.to)))
    && new Set(value.map(c => c.id)).size === value.length;
}

export async function importZoneIcons(layoutFile: string, layout: Layout): Promise<Layout> {
  if (!layout.zones.length) return layout;
  const base = path.join(path.dirname(layoutFile), 'zone-icons');
  const pending = base + '.pending.json';
  const changes = await loadJson<Change[]>(pending, [], validChanges);
  if (!changes.length) return layout;
  const byId = new Map(changes.map(c => [c.id, c]));
  const undo: Change[] = [];
  const zones = layout.zones.map(zone => {
    const change = byId.get(zone.id);
    if (!change || zone.kind !== 'folder' || zone.hiddenAt !== undefined
      || (zone.icon ?? null) !== change.from || change.from === change.to) return zone;
    undo.push({ id: zone.id, from: change.to, to: change.from });
    const next = { ...zone };
    if (change.to === null) delete next.icon;
    else next.icon = change.to;
    return next;
  });
  try {
    // Consume before committing so a later manual choice can never retrigger this batch.
    // The archived input also permits a retry if writing the rollback or layout fails.
    const archive = base + '.' + Date.now();
    await rename(pending, archive + '.received.json');
    if (!undo.length) return layout;
    await saveJsonAtomic(archive + '.undo.json', undo);
    const result = { ...layout, zones };
    await saveJsonAtomic(layoutFile, result);
    return result;
  } catch (error) {
    console.error('Zone icons could not be imported', error);
    return layout;
  }
}
