// The New session dialog's choices, kept pure: the folders it offers, and the form's state as the
// owner switches provider, picks a model and types the first message.
import { withFiles, type FileRef } from '../../../shared/attachments.ts';
import type { NewSessionRequest, ProviderOptions } from '../../../shared/bridge.ts';
import { effortFor } from '../../../shared/settings.ts';
import type { ImageRef, SessionProvider } from '../../../shared/chat.ts';
import type { Layout, SessionView, ZoneLayout } from '../../../shared/types.ts';
import { DEFAULT_SAFETY, levelForMode, modeAllowed, modeFor, permissionLabels, type SafetyLevel } from '../../../shared/safety.ts';
import { zoneRoot as rootOf } from '../../../shared/projectRoot.ts';

export const CHOOSE_FOLDER = 'Other folder…';
export { rootOf };

export type FolderChoice =
  | { kind: 'folder'; label: string; path: string; hueIndex: number | null; color?: string; icon?: ZoneLayout['icon'] }
  | { kind: 'choose'; label: string; path: null; hueIndex: null; color?: undefined; icon?: undefined };

const lastSegment = (p: string): string => p.split('/').filter((s) => s !== '').at(-1) ?? p;

const NONE: ReadonlySet<string> = new Set();

/** The zone key of a folder, as the reader's folderOf: its root's last segment. */
export const keyOf = (path: string): string => lastSegment(rootOf(path));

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

/** What else the dialog knows about folders: where projects' orchestrators work, and which
    paths are gone from disk (a removed temporary checkout, a deleted project). */
export interface FolderSources {
  projectFolders?: readonly string[];
  gone?: ReadonlySet<string>;
}

/** The folder a zone's "+" starts a session in: where its latest session ran, else the folder the
    zone was made for; or null (a custom zone, "No folder", or neither known). Paths in `gone` are
    skipped. */
export function zoneFolder(zone: ZoneLayout, sessions: SessionView[], gone: ReadonlySet<string> = NONE): string | null {
  if (zone.kind !== 'folder' || !zone.folder) return null;
  const used = folderPaths(sessions).get(zone.folder)?.find((p) => !gone.has(p.path))?.path;
  if (used) return used;
  return zone.path && !gone.has(zone.path) ? zone.path : null;
}

/** A project's folder for a new session: the project's own (where its orchestrator works), else
    as zoneFolder; never one in `gone`. */
export function projectFolder(zone: ZoneLayout, sessions: SessionView[], src: FolderSources = {}): string | null {
  if (zone.kind !== 'folder' || !zone.folder) return null;
  const gone = src.gone ?? NONE;
  const own = (src.projectFolders ?? []).find((p) => p.startsWith('/') && keyOf(p) === zone.folder && !gone.has(p));
  return own ?? zoneFolder(zone, sessions, gone);
}

/** Every folder the dialog might offer, to look up on disk once it opens. */
export function candidateFolders(sessions: SessionView[], layout: Layout, extra: readonly (string | null)[] = []): string[] {
  const paths = new Set<string>();
  for (const list of folderPaths(sessions).values()) for (const p of list) paths.add(p.path);
  for (const z of layout.zones) if (z.kind === 'folder' && z.path) paths.add(z.path);
  for (const p of extra) if (p) paths.add(p);
  return [...paths].filter((p) => p.startsWith('/'));
}

/** The project zone a folder belongs to, if any. */
export function zoneOfFolder(path: string, layout: Layout): ZoneLayout | null {
  const key = keyOf(path);
  return layout.zones.find((z) => z.kind === 'folder' && z.folder === key) ?? null;
}

/** A folder that is gone, as its project's folder that is still there; null when there is none. */
export function liveFolder(path: string, sessions: SessionView[], layout: Layout, src: FolderSources): string | null {
  if (!src.gone?.has(path)) return path;
  const zone = zoneOfFolder(path, layout);
  return zone ? projectFolder(zone, sessions, src) : null;
}

/**
 * The projects, most recently used first, then "Other folder…". A project is a folder zone, and
 * stands for its own folder (projectFolder); the "No folder" zone offers none, nor does a project
 * whose folders are all gone. Folders the owner picked in this dialog (`picked`, newest first) come
 * before them all.
 */
export function folderChoices(sessions: SessionView[], layout: Layout, picked: string[] = [], src: FolderSources = {}): FolderChoice[] {
  const gone = src.gone ?? NONE;
  const used = folderPaths(sessions);
  const zones = layout.zones
    .flatMap((z) => {
      if (z.kind !== 'folder' || !z.folder) return [];
      const at = used.get(z.folder)?.[0]?.at;
      // A project the owner removed stays out until a session runs there again.
      if (z.hiddenAt !== undefined && (at ?? 0) < z.hiddenAt) return [];
      const known = at !== undefined || z.path !== undefined || (src.projectFolders ?? []).some((p) => keyOf(p) === z.folder);
      const path = known ? projectFolder(z, sessions, src) : null;
      return path ? [{ label: z.name, path, hueIndex: z.hueIndex, color: z.color, icon: z.icon, at: at ?? 0 }] : [];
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
  /** An explicit Auto must survive a higher Settings default, even after switching logins. */
  pickedSafety?: true;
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

/** Auto is a safe preset even if the CLI defaults to unrestricted access. ACP resolves
    its actual presets from session/new, after model selection. */
function modeAt(provider: SessionProvider, level: SafetyLevel, current: string | null, options: ProviderOptions | null): string | null {
  if (provider === 'acp') return null;
  const restricted = current === 'plan' || current === 'read-only';
  const base = level === 'auto' && !restricted ? modeOf(options) ?? 'auto' : current;
  return modeFor(provider, level, base);
}

// ACP options may describe an unrelated session. Resolve modes at launch.
function draftMode(provider: SessionProvider, safety: SafetyLevel, options: ProviderOptions | null) {
  return provider === 'acp' || !options ? null : modeAt(provider, safety, modeOf(options), options);
}

/** Another provider: its own default model, and its mode for the level already picked (or none
    until its options arrive). Full access is a choice for one login only. */
export function switchProvider(form: NewSessionForm, choice: ProviderChoice, options: ProviderOptions | null): NewSessionForm {
  const next = fromChoice(choice);
  const safety = form.safety === 'turbo' && choiceOf(form) !== choice ? 'auto' : form.safety;
  return { ...form, ...next, safety, model: options?.model ?? null, effort: options?.effort ?? null, mode: draftMode(next.provider, safety, options) };
}

/** Another level: the mode moves to one that fits it, so the two never contradict each other. */
export function chooseSafety(form: NewSessionForm, options: ProviderOptions | null, safety: SafetyLevel): NewSessionForm {
  return { ...form, safety, pickedSafety: true, mode: modeAt(form.provider, safety, form.mode, options) };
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
  const mode = form.mode ?? (form.provider === 'codex' ? modeAt('codex', form.safety, null, options) : null);
  return {
    provider: form.provider, cwd: form.cwd, model, effort: form.effort, mode, text: withFiles(form.provider, form.text, files), images,
    ...(form.provider === 'acp' ? { agent: form.agent! } : {}),
    // Leave the legacy request untouched only when no level was chosen.
    ...(form.pickedSafety || form.safety !== DEFAULT_SAFETY ? { safety: form.safety } : {}),
  };
}

/** Resolve only fresh, directly authored requests. The same result drives the
 * displayed chip and the launch. ACP negotiates after the model is selected,
 * since its cached options can belong to another session. */
export function ownerPermissions(provider: SessionProvider, options: ProviderOptions | null, safety: SafetyLevel) {
  if (provider === 'acp' || !options) return { safety, mode: null };
  const preferred = modeFor(provider, safety, 'auto')!;
  const compatible = options.modes.filter(m => modeAllowed(provider, safety, m.id));
  const mode = compatible.find(m => m.id === preferred) ?? compatible[0];
  if (!mode) return { safety, mode: null, error: permissionLabels[safety] + ' is unavailable here. Choose another permission level.' };
  return { safety, mode: mode.id };
}

export function ownerDraft(form: NewSessionForm, options: ProviderOptions | null, preference?: SafetyLevel) {
  const level = form.pickedSafety ? form.safety : preference;
  if (!level) return { form, error: undefined };
  const { error, ...permissions } = ownerPermissions(form.provider, options, level);
  return { form: { ...form, ...permissions, pickedSafety: true as const }, error };
}
