// Project metadata supplies a default display label only. The Store, folder bindings,
// project relay and saved layout continue to use the original names and ids.
import fs from 'node:fs/promises';
import path from 'node:path';
import { mapFiles } from '../server/adapter/mapFiles.ts';
import { zoneRoot } from '../shared/projectRoot.ts';
import type { Layout, LayoutOp, Snapshot } from '../shared/types.ts';

const studio = 'Tonir Studio';
const studioOrange = '#ff943d';
const isHost = (folder: string) => folder === 'tonir-engine' || folder === 'tonir-studio';

function pluginName(id: string): string | null {
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id)) return null;
  const label = studio + ': ' + id.split('-').map(word => word[0]!.toUpperCase() + word.slice(1)).join(' ');
  return label.length <= 60 ? label : null;
}

// A bound folder with its exact Studio label already identifies itself, even
// offline. Never infer membership from a prefix or a custom title alone.
function savedStudioName(folder: string, name: string): string | null {
  if (!name.startsWith(studio)) return null;
  if (isHost(folder)) return name === studio ? studio : null;
  const label = pluginName(folder.replace(/^tonir-/, ''));
  return label && (name === label || name === label.replace(': ', ' · ')) ? label : null;
}

function placeholder(icon: string, name: string) {
  return icon === 'square' || icon === (name === studio ? 'anvil' : 'folder');
}

async function metadata(dir: string, file: string) {
  try {
    const filename = path.join(dir, file);
    const stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.size > 64 * 1024) return;
    return JSON.parse(await fs.readFile(filename, 'utf8')) as Record<string, unknown> | null;
  } catch { return; }
}

async function directory(dir: string) {
  return fs.lstat(dir).then(stat => stat.isDirectory(), () => false);
}

async function studioLabel(root: string): Promise<string | null> {
  const folder = path.basename(root);
  if (isHost(folder)) {
    const host = path.join(root, 'tonir-ts');
    if (await directory(host) && (await metadata(host, 'package.json'))?.name === 'tonir-studio') return studio;
    if ((await metadata(root, 'package.json'))?.name === 'tonir-studio') return studio;
    return null;
  }

  // Studio packages can keep tonir.json at the repo root or under the plugin id.
  // A game merely containing a plugins directory isn't a plugin.
  const id = folder.replace(/^tonir-/, '');
  const label = pluginName(id);
  if (!label) return null;
  const nested = path.join(root, id);
  const manifest = await metadata(root, 'tonir.json') ??
    (id !== folder && await directory(nested) ? await metadata(nested, 'tonir.json') : null);
  if (manifest) {
    return manifest.id === id && typeof manifest.version === 'string' && /^\d+\.\d+\.\d+$/.test(manifest.version)
      && typeof manifest.entry === 'string' && /\.(ts|js)$/.test(manifest.entry) ? label : null;
  }
  // Older bundled editors have a Studio installer and entry instead of a manifest.
  const integration = path.join(root, 'tonir');
  if (!await directory(integration)) return null;
  const regular = (file: string) => fs.lstat(path.join(integration, file)).then(stat => stat.isFile(), () => false);
  return await regular('plugin.ts') && await regular('install.mjs') &&
    (await metadata(root, 'package.json'))?.name === folder ? label : null;
}

interface Label {
  folder: string;
  name: string | null;
}

interface Binding {
  savedName: string;
  label: Label;
}

type Board = Pick<Snapshot, 'layout' | 'sessions'>;

/** Resolve each distinct checkout once per launch, including misses. A late result
    cannot overwrite an edit or a new binding. No filesystem reads in snapshot(). */
export class ZoneNames {
  private readonly cache = new Map<string, Label>();
  private bindings = new Map<string, Binding>();

  async update({ layout, sessions }: Board, projects: string[]): Promise<boolean> {
    const roots = new Map<string, string | null>();
    const add = (folder: string) => {
      if (!path.isAbsolute(folder)) return;
      const root = path.resolve(zoneRoot(folder));
      const key = path.basename(root);
      roots.set(key, !roots.has(key) || roots.get(key) === root ? root : null);
    };
    for (const project of projects) add(project);
    for (const session of sessions) add(session.cwd);
    for (const zone of layout.zones) if (zone.kind === 'folder' && zone.path) add(zone.path);
    const bindings = new Map<string, Binding>();
    const active = new Set<string>();
    const fresh: { root: string; label: Label }[] = [];
    for (const zone of layout.zones) {
      if (zone.kind !== 'folder' || !zone.folder) continue;
      const root = roots.get(zone.folder);
      if (!root || (zone.path && path.resolve(zone.path) !== root)) continue;
      if (zone.name !== zone.folder) {
        const name = savedStudioName(zone.folder, zone.name);
        if (name) bindings.set(zone.id, { savedName: zone.name, label: { folder: zone.folder, name } });
        continue;
      }
      active.add(root);
      let label = this.cache.get(root);
      if (!label) {
        label = { folder: zone.folder, name: null };
        this.cache.set(root, label);
        fresh.push({ root, label });
      }
      bindings.set(zone.id, { savedName: zone.name, label });
    }
    this.bindings = bindings;
    for (const root of this.cache.keys()) if (!active.has(root)) this.cache.delete(root);
    if (!fresh.length) return false;
    const found = await mapFiles(fresh, async ({ root, label }) => {
      label.name = await studioLabel(root);
      return label.name && this.cache.get(root) === label;
    });
    return found.some(Boolean);
  }

  display(layout: Layout): Layout {
    if (!this.bindings.size) return layout;
    let changed = false;
    const zones = layout.zones.map(zone => {
      const binding = this.bindings.get(zone.id);
      const name = binding?.label.name;
      if (!name || zone.kind !== 'folder' || zone.folder !== binding.label.folder || zone.name !== binding.savedName) return zone;
      const useDefault = !zone.icon || (!zone.iconChosen && placeholder(zone.icon, name));
      const icon = useDefault ? 'tonir' as const : zone.icon;
      const color = zone.color ?? studioOrange;
      if (zone.name === name && zone.icon === icon && zone.color === color) return zone;
      changed = true;
      return { ...zone, name, icon, color };
    });
    return changed ? { ...layout, zones } : layout;
  }

  // The appearance dialog submits all three fields even when only one changed.
  forSave(op: LayoutOp): LayoutOp {
    if (op.type !== 'editZone' && op.type !== 'setZoneIcon') return op;
    const binding = this.bindings.get(op.id);
    if (!binding?.label.name) return op;
    // Distinguish a newly chosen square, folder or anvil from an old default.
    const selected = placeholder(op.icon, binding.label.name) ? { iconChosen: true as const } : {};
    if (op.type === 'setZoneIcon') return { ...op, ...selected };
    return { ...op, ...selected, name: op.name === binding.label.name ? binding.savedName : op.name };
  }
}
