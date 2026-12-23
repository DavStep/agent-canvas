// The caller is fixed by the MCP connection. No project path, role, renderer action or
// session identity is taken from model arguments.
import { relayDefinitions, type ProjectRelay, type RelayHost } from './projectRelay.ts';
import { z } from 'zod';
import { ZONE_ICONS } from '../../shared/zoneAppearance.ts';
import { zoneIdFor } from '../../shared/layoutOps.ts';
import { zoneRoot } from '../../shared/projectRoot.ts';
import type { Snapshot, ZoneLayout } from '../../shared/types.ts';
import type { CanvasApi, CanvasTool, ToolResult } from './tools.ts';

type Scope = { kind: 'canvas'; id?: string } | { kind: 'project'; folder: string; id?: string } | { kind: 'worker'; folder: string; id: string };
export interface BackgroundHost extends Pick<RelayHost, 'profiles' | 'mainCanvas'>, Pick<CanvasApi, 'snapshot' | 'applyLayout'> {
  relay?: ProjectRelay;
  folders(folder: string): Promise<string[]>;
  activeProject(id: string, folder: string): boolean;
  coordinator(id: string): boolean;
  preview(folder: string): { id: string; type: string; status: string; hasAddress: boolean; selected: boolean }[] | undefined;
  flags(args: Record<string, unknown>): Promise<ToolResult>;
  mayEdit(id: string, detail: string): Promise<boolean>;
  artifactDirectory(id: string): string;
}

const id = z.string().min(1).max(512);
const ok = (data: unknown) => ({ text: JSON.stringify(data), isError: false });
const unavailable = () => new Error('Target unavailable or outside this scope. Refresh project_status and check the id.');
const find = (s: Snapshot, id: string) => s.sessions.find(c => c.id === id && !Object.hasOwn(s.layout.archivedChats ?? {}, id));

// Resolve a worker through the primary conversation of its checkout. Use the
// same directory for admission, final dispatch and release of approved replies.
export function relayDirectory(
  host: Pick<BackgroundHost, 'coordinator' | 'activeProject' | 'folders'>,
  snapshot: () => Pick<Snapshot, 'sessions' | 'layout'>,
  registry: { projectChats(): Record<string, string>; role(id: string): unknown },
): Pick<RelayHost, 'projects' | 'source' | 'current' | 'aliases'> {
  const current: RelayHost['current'] = ({ kind, id, folder }) => {
    const snap = snapshot();
    if (Object.hasOwn(snap.layout.archivedChats ?? {}, id)) return false;
    if (kind === 'canvas') return host.coordinator(id) && !registry.role(id);
    if (kind === 'project') return !!folder && host.activeProject(id, folder);
    return !!folder && !host.coordinator(id) && snap.sessions.some(s => s.id === id && s.cwd === folder);
  };
  return {
    current,
    aliases() {
      const names = new Map<string, string[]>();
      for (const zone of snapshot().layout.zones) {
        if (zone.kind === 'folder' && zone.path && zone.hiddenAt == null)
          names.set(zone.path, [...(names.get(zone.path) ?? []), zone.name]);
      }
      return names;
    },
    projects() {
      const archived = snapshot().layout.archivedChats ?? {};
      return Object.fromEntries(Object.entries(registry.projectChats()).filter(([folder, id]) =>
        !Object.hasOwn(archived, id) && host.activeProject(id, folder)));
    },
    async source(caller) {
      if (current(caller)) {
        if (caller.kind === 'canvas') return 'Canvas';
        if (caller.kind === 'project') return caller.folder!;
        const [primary] = await host.folders(caller.folder!);
        if (primary && current(caller)) return primary;
      }
      throw new Error('This conversation is no longer active in its project.');
    },
  };
}

async function context(host: BackgroundHost, scope: Scope) {
  const roots = scope.kind === 'canvas' ? null : await host.folders(scope.folder);
  const snap = host.snapshot();
  if (scope.kind === 'project' && (!scope.id || !host.activeProject(scope.id, scope.folder))) throw unavailable();
  if (scope.kind === 'worker' && (find(snap, scope.id)?.cwd !== scope.folder || host.coordinator(scope.id))) throw unavailable();
  const inside = (cwd: string) => !roots || roots.includes(cwd);
  const actorStart = scope.kind === 'worker' ? find(snap, scope.id)?.startedAt : undefined;
  // Do not infer authority from a manual assignment or basename. Even with a recorded
  // path, two unrelated projects may share a folder zone. Fail closed on ambiguity.
  const byFolder = new Map<string, Set<string>>();
  for (const c of snap.sessions) {
    if (!c.folder) continue;
    const dirs = byFolder.get(c.folder) ?? new Set<string>();
    dirs.add(zoneRoot(c.cwd));
    byFolder.set(c.folder, dirs);
  }
  const zonePaths = (z: ZoneLayout) => {
    if (z.kind !== 'folder') return [];
    const dirs = new Set(byFolder.get(z.folder ?? ''));
    if (z.path) dirs.add(z.path);
    return [...dirs];
  };
  const zones = snap.layout.zones.filter(z => {
    if (!roots) return true;
    const dirs = zonePaths(z);
    return dirs.length > 0 && dirs.every(inside);
  });
  const zone = (id: string) => {
    const match = zones.find(z => z.id === id);
    if (!match || snap.layout.zones.filter(z => z.id === id).length !== 1) throw unavailable();
    return match;
  };
  const chat = (target: string) => {
    const c = find(snap, target);
    if (!c || !inside(c.cwd) || (scope.kind === 'worker' && target !== scope.id)
      || (scope.kind === 'project' && host.coordinator(target) && target !== scope.id)) throw unavailable();
    return c;
  };
  return { snap, zones, zonePaths, inside, chat, zone, actorStart };
}

export function backgroundDefinitions(worker: boolean, project = false): Pick<CanvasTool, 'name' | 'description' | 'shape' | 'readOnly'>[] {
  const target: z.ZodRawShape = worker ? { id: id.optional().describe("If given, must be your own chat id.") } : { id };
  return [
    ...relayDefinitions(project, worker),
    { name: 'project_status', description: 'Scoped to this project for project and worker chats. Empty zones can mean no unambiguous local match. Use discover_projects for other projects. Read project zones, exact zone ids, icons, chat state counts and current Run preview status without opening or starting anything. Returns valid icon ids.' + (worker ? ' Includes your chat id.' : ''),
      shape: {}, readOnly: true },
    { name: 'set_project_icon', description: 'Set only the icon of an existing zone by exact zone id and registry icon id from project_status. No file paths. Repeating the same choice is harmless.',
      shape: { id, icon: z.enum(ZONE_ICONS) }, readOnly: false },
    { name: 'chat_flags', description: 'Read pin eligibility, pin and manual Needs attention mark for ' + (worker ? 'this chat.' : 'one chat by exact id.'),
      shape: target, readOnly: true },
    { name: 'set_chat_flags', description: 'Pin/unpin or set/clear the manual Needs attention mark for ' + (worker ? 'this chat only.' : 'one chat by exact id.') + ' Supply pinned and/or attention as true or false. Never answers a request, marks a reply seen or changes permissions.',
      shape: { ...target, pinned: z.boolean().optional(), attention: z.boolean().optional() }, readOnly: false },
    ...(worker ? [{ name: 'artifact_directory', description: 'Get this chat’s folder for evidence and deliverables. Keep routine reports there without linking them. For a requested or useful file, link its expanded path once with a Download label.', shape: {}, readOnly: true }] : []),
  ];
}

export async function backgroundCall(host: BackgroundHost | undefined, scope: Scope, name: string, raw: Record<string, unknown>): Promise<ToolResult> {
  try {
    const project = scope.kind === 'project';
    if (relayDefinitions(project, scope.kind === 'worker').some(d => d.name === name)) {
      if (!host?.relay || !scope.id) throw unavailable();
      return ok(await host.relay.call({ ...scope, id: scope.id }, name, raw));
    }
    const def = backgroundDefinitions(scope.kind === 'worker', project).find(d => d.name === name);
    if (!def || !host) throw unavailable();
    const args = z.strictObject(def.shape).parse(raw) as { id?: string; icon?: typeof ZONE_ICONS[number]; pinned?: boolean; attention?: boolean };
    let ctx = await context(host, scope);
    if (name === 'artifact_directory' && scope.kind === 'worker') return ok({ directory: host.artifactDirectory(scope.id) });
    if (name === 'project_status') {
      const { snap, inside, zones, zonePaths } = ctx;
      const counts = new Map<string, Record<string, number>>();
      for (const c of snap.sessions) if (inside(c.cwd)) {
        const key = zoneIdFor(c, snap.layout);
        const bucket = counts.get(key) ?? {};
        bucket[c.state] = (bucket[c.state] ?? 0) + 1;
        counts.set(key, bucket);
      }
      return ok({ iconIds: ZONE_ICONS, chatId: scope.kind === 'canvas' ? undefined : scope.id,
        ...(scope.kind !== 'canvas' && !zones.length && { scope: 'No unambiguous zone in this project. Use discover_projects for other projects.' }),
        zones: zones.map(z => ({ id: z.id, name: z.name, icon: z.icon ?? 'square', hidden: z.hiddenAt !== undefined,
          chats: counts.get(z.id) ?? {}, previews: zonePaths(z).flatMap(dir => host.preview(dir) ?? []) })) });
    }
    if (name === 'set_project_icon') {
      const zone = ctx.zone(args.id!);
      const icon = args.icon!;
      const { id, path, folder, icon: previous } = zone;
      const { actorStart } = ctx;
      const changed = (zone.icon ?? 'square') !== icon;
      if (changed && scope.kind === 'worker') {
        if (!await host.mayEdit(scope.id, `Set the icon of ${zone.id} to ${icon}`)) throw new Error('Owner declined.');
        ctx = await context(host, scope);
        const current = ctx.zone(args.id!);
        if (ctx.actorStart !== actorStart || current.path !== path || current.icon !== previous || current.folder !== folder) throw unavailable();
      }
      if (changed) host.applyLayout({ type: 'setZoneIcon', id, icon });
      return ok({ id, icon, changed });
    }
    if (scope.kind === 'worker' && args.id !== undefined && args.id !== scope.id) throw unavailable();
    const target = scope.kind === 'worker' ? scope.id : args.id!;
    const { startedAt, cwd } = ctx.chat(target);
    if (name === 'set_chat_flags') {
      if (args.pinned === undefined && args.attention === undefined) throw new Error('Supply pinned or attention.');
      if (scope.kind === 'worker') {
        if (!await host.mayEdit(target, `Change this chat’s flags to ${JSON.stringify(args)}`)) throw new Error('Owner declined.');
        const current = (await context(host, scope)).chat(target);
        if (current.startedAt !== startedAt || current.cwd !== cwd) throw unavailable();
      }
    }
    return await host.flags({ ...args, id: target, cwd, startedAt, expires: Date.now() + 9000 });
  } catch (e) {
    return { isError: true, text: e instanceof z.ZodError ? 'Invalid arguments. Check the exact ids and boolean flags.' : String(e) };
  }
}

export function backgroundTools(scope?: () => Scope): CanvasTool[] {
  return backgroundDefinitions(false, !!scope).map(def => ({ ...def, safe: true,
    handler: (api, args) => backgroundCall(api.background, scope?.() ?? { kind: 'canvas', id: api.canvasThread?.() }, def.name, args) }));
}
