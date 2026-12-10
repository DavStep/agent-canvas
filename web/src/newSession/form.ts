// The New session dialog's choices, kept pure: the folders it offers, and the form's state as the
// owner switches provider, picks a model and types the first message.
import { withFiles, type FileRef } from '../../../shared/attachments.ts';
import type { NewSessionRequest, ProviderOptions } from '../../../shared/bridge.ts';
import { effortFor } from '../../../shared/settings.ts';
import type { ImageRef, SessionProvider } from '../../../shared/chat.ts';
import type { Layout, SessionView, ZoneLayout } from '../../../shared/types.ts';
import { DEFAULT_SAFETY, levelForMode, modeAllowed, modeFor, type SafetyLevel } from '../../../shared/safety.ts';
import { outsideAgentCanvas } from '../../../shared/projectRoot.ts';

export const CHOOSE_FOLDER = 'Choose folder…';
/** As the reader's folderOf: a worktree belongs to the repository it was made from. */
const WORKTREES = '/.claude/worktrees/';

export type FolderChoice =
  | { kind: 'folder'; label: string; path: string; hueIndex: number | null; color?: string; icon?: ZoneLayout['icon'] }
  | { kind: 'choose'; label: string; path: null; hueIndex: null; color?: undefined; icon?: undefined };

const lastSegment = (p: string): string => p.split('/').filter((s) => s !== '').at(-1) ?? p;

/** The folder a session's zone stands for: its working directory, or the repository of a worktree;
    never the project's own `.agent-canvas` folder. */
export function rootOf(path: string): string {
  const cwd = outsideAgentCanvas(path);
  const wt = cwd.indexOf(WORKTREES);
  return wt === -1 ? cwd : cwd.slice(0, wt);
}

const NONE: ReadonlySet<string> = new Set();

/** Each folder's paths, from where its sessions ran, the most recently used first. */
function folderPaths(sessions: SessionView[]): Map<string, { path: string; at: number }[]> {
  const byFolder = new Map<string, Map<string, number>>();
  for (const s of sessions) {
    if (s.folder === '' || s.cwd === '') continue;
    const at = Math.max(s.stateSince, s.startedAt);
    const paths = byFolder.get(s.folder) ?? new Map<string, number>();
    const path = rootOf(s.cwd);
    paths.set(path, Math.max(paths.get(path) ?? 0, at));
    byFolder.set(s.folder, paths);
  }
  return new Map([...byFolder].map(([folder, paths]) =>
    [folder, [...paths].map(([path, at]) => ({ path, at })).sort((a, b) => b.at - a.at)]));
}

/** Each folder's path, from the session there used most recently whose folder is still on disk
    (`gone`: paths known to be missing, such as a removed temporary checkout), and when the folder
    was last used at all. */
function latestPaths(sessions: SessionView[], gone: ReadonlySet<string> = NONE): Map<string, { path: string; at: number }> {
  const latest = new Map<string, { path: string; at: number }>();
  for (const [folder, paths] of folderPaths(sessions)) {
    const live = paths.find((p) => !gone.has(p.path));
    if (live) latest.set(folder, { path: live.path, at: paths[0]!.at });
  }
  return latest;
}

/** The folder a zone's "+" starts a session in: where its latest session ran, else the folder the
    zone was made for; or null (a custom zone, "No folder", or neither known). Paths in `gone` are
    skipped. */
export function zoneFolder(zone: ZoneLayout, sessions: SessionView[], gone: ReadonlySet<string> = NONE): string | null {
  if (zone.kind !== 'folder' || !zone.folder) return null;
  const used = latestPaths(sessions, gone).get(zone.folder)?.path;
  if (used) return used;
  return zone.path && !gone.has(zone.path) ? zone.path : null;
}

/** Every folder the dialog might offer, to look up on disk once it opens. */
export function candidateFolders(sessions: SessionView[], layout: Layout, extra: (string | null)[] = []): string[] {
  const paths = new Set<string>();
  for (const list of folderPaths(sessions).values()) for (const p of list) paths.add(p.path);
  for (const z of layout.zones) if (z.kind === 'folder' && z.path) paths.add(z.path);
  for (const p of extra) if (p) paths.add(p);
  return [...paths].filter((p) => p.startsWith('/'));
}

/** A folder that is gone, as the same zone's folder that is still there; null when the zone has none. */
export function liveFolder(path: string, sessions: SessionView[], layout: Layout, gone: ReadonlySet<string>): string | null {
  if (!gone.has(path)) return path;
  const folder = sessions.find((s) => s.cwd !== '' && rootOf(s.cwd) === path)?.folder
    ?? layout.zones.find((z) => z.path === path)?.folder;
  const zone = folder ? layout.zones.find((z) => z.kind === 'folder' && z.folder === folder) : undefined;
  return zone ? zoneFolder(zone, sessions, gone) : null;
}

/**
 * The zones' folders, most recently used first, then "Choose folder…". A folder zone stands for
 * the folder its sessions ran in (the latest one's still on disk, else the folder the zone was
 * made for); the "No folder" zone offers none. Folders the owner picked in this dialog (`picked`,
 * newest first) come before them all. Paths in `gone` are never offered.
 */
export function folderChoices(sessions: SessionView[], layout: Layout, picked: string[] = [], gone: ReadonlySet<string> = NONE): FolderChoice[] {
  const latest = latestPaths(sessions, gone);
  const lastUsed = latestPaths(sessions);
  const zones = layout.zones
    .flatMap((z) => {
      if (z.kind !== 'folder' || !z.folder) return [];
      const used = latest.get(z.folder)
        ?? (lastUsed.has(z.folder) && z.path && !gone.has(z.path) ? { path: z.path, at: lastUsed.get(z.folder)!.at } : undefined);
      return used ? [{ label: z.name, path: used.path, hueIndex: z.hueIndex, color: z.color, icon: z.icon, at: used.at }] : [];
    })
    .sort((a, b) => b.at - a.at);
  const byPath = new Map(zones.map((z) => [z.path, z]));
  const live = [...new Set(picked.filter((p) => !gone.has(p)))];
  const first: FolderChoice[] = live.map((path) => {
    const zone = byPath.get(path);
    return { kind: 'folder', label: zone?.label ?? lastSegment(path), path, hueIndex: zone?.hueIndex ?? null, color: zone?.color, icon: zone?.icon };
  });
  const rest: FolderChoice[] = zones.filter((z) => !live.includes(z.path))
    .map(({ label, path, hueIndex, color, icon }) => ({ kind: 'folder', label, path, hueIndex, color, icon }));
  return [...first, ...rest, { kind: 'choose', label: CHOOSE_FOLDER, path: null, hueIndex: null }];
}

export interface NewSessionForm {
  provider: SessionProvider;
  /** The ACP agent's id when provider is 'acp', else null. */
  agent: string | null;
  cwd: string | null;
  /** null until the provider's options have arrived. */
  model: string | null;
  /** The thinking level; null: the model's own default (or it has none to pick). */
  effort: string | null;
  mode: string | null;
  /** The safety level (shared/safety.ts): Auto unless the owner picks another. */
  safety: SafetyLevel;
  text: string;
}

export function initialForm(provider: SessionProvider, cwd: string | null): NewSessionForm {
  return { provider, agent: null, cwd, model: null, effort: null, mode: null, safety: DEFAULT_SAFETY, text: '' };
}

/** What the "Start with" choice is: 'claude', 'codex', or `acp:<agent id>`. Options are kept by it. */
export type ProviderChoice = string;
export const choiceOf = (form: Pick<NewSessionForm, 'provider' | 'agent'>): ProviderChoice =>
  form.provider === 'acp' ? `acp:${form.agent ?? ''}` : form.provider;
/** A choice back as the form's provider and agent. */
export function fromChoice(choice: ProviderChoice): { provider: SessionProvider; agent: string | null } {
  if (choice.startsWith('acp:')) return { provider: 'acp', agent: choice.slice(4) };
  return { provider: choice === 'codex' ? 'codex' : 'claude', agent: null };
}

/** An agent may offer no permission modes at all: then there is no mode to pick. */
const modeOf = (options: ProviderOptions | null): string | null => (options?.mode ? options.mode : null);

/** The mode a level runs in for this provider: Auto goes back to the provider's own default,
    the other levels keep the current mode when it fits and take their own otherwise. */
function modeAt(provider: SessionProvider, level: SafetyLevel, current: string | null, options: ProviderOptions | null): string | null {
  const own = modeOf(options);
  if (provider === 'acp') return current;
  if (level === 'auto') return own !== null && modeAllowed(provider, 'auto', own, own) ? own : modeFor(provider, 'auto', current, own);
  return modeFor(provider, level, current, own);
}

// ACP only reports the active mode of an existing session. Inherit session/new until the owner picks.
function draftMode(provider: SessionProvider, safety: SafetyLevel, options: ProviderOptions | null) {
  return provider === 'acp' || !options ? null : modeAt(provider, safety, modeOf(options), options);
}

/** Another provider: its own default model, and its mode for the level already picked (or none
    until its options arrive). The level stays: it is the owner's choice for this session. */
export function switchProvider(form: NewSessionForm, choice: ProviderChoice, options: ProviderOptions | null): NewSessionForm {
  const next = fromChoice(choice);
  return { ...form, ...next, model: options?.model ?? null, effort: options?.effort ?? null, mode: draftMode(next.provider, form.safety, options) };
}

/** Another level: the mode moves to one that fits it, so the two never contradict each other. */
export function chooseSafety(form: NewSessionForm, options: ProviderOptions | null, safety: SafetyLevel): NewSessionForm {
  return { ...form, safety, mode: options ? modeAt(form.provider, safety, form.mode, options) : form.mode };
}

/** Another mode: the level follows one that does not fit it (Bypass and Full access are Turbo,
    unless Full access is simply the owner's Codex config). */
export function chooseMode(form: NewSessionForm, options: ProviderOptions | null, mode: string): NewSessionForm {
  return { ...form, mode, safety: levelForMode(form.provider, form.provider === 'acp' ? form.safety : 'auto', mode, modeOf(options)) };
}

/** Another model: the thinking level stays when the model takes it, else the model's own. */
export function chooseModel(form: NewSessionForm, options: ProviderOptions | null, model: string): NewSessionForm {
  return { ...form, model, effort: effortFor(options?.models.find((m) => m.id === model), form.effort) };
}

/** A provider's options arrived: the current provider's fill in what is not chosen yet. */
export function withOptions(form: NewSessionForm, choice: ProviderChoice, options: ProviderOptions): NewSessionForm {
  if (choice !== choiceOf(form) || (form.model !== null && form.mode !== null)) return form;
  // The mode for the level picked while the options were on their way.
  const mode = form.mode ?? draftMode(form.provider, form.safety, options);
  if (form.model !== null) return { ...form, mode };
  return { ...form, model: options.model, effort: options.effort, mode };
}

/** A folder and a first message (words, images, files or any of them), and no start already on its way. */
export function canStart(form: NewSessionForm, starting: boolean, images: ImageRef[] = [], files: FileRef[] = []): boolean {
  return !starting && form.cwd !== null && (form.text.trim() !== '' || images.length > 0 || files.length > 0);
}

/** The provider's own default model goes as null, so the engine picks it (for Codex, explicitly);
    a default saved in Settings goes by its id.
    Files go by path in the text, the way the provider's own app writes them. */
export function startRequest(form: NewSessionForm, options: ProviderOptions | null, images: ImageRef[] = [], files: FileRef[] = []): NewSessionRequest {
  if (form.cwd === null) throw new Error('Choose a folder first');
  const own = options?.models.find((m) => m.id === form.model)?.isDefault === true;
  const model = form.provider !== 'acp' && own ? null : form.model;
  if (form.provider === 'acp' && !form.agent) throw new Error('Choose an agent first');
  return {
    provider: form.provider, cwd: form.cwd, model, effort: form.effort, mode: form.mode, text: withFiles(form.provider, form.text, files), images,
    ...(form.provider === 'acp' ? { agent: form.agent! } : {}),
    // Auto goes unsaid, as before levels: the request is then exactly what it always was.
    ...(form.safety !== DEFAULT_SAFETY ? { safety: form.safety } : {}),
  };
}
