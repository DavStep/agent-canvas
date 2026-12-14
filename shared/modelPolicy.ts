import type { ProviderOptions, SessionDefaults } from './bridge.ts';
import type { ModelOption, Provider } from './chat.ts';
import { modelLabel, modelName } from './modelLabel.ts';

/** The pairs allowed until the owner edits the list in Settings → Models (and the migration's
    starting point: a saved list keeps only what was ticked). */
export const MODEL_PROFILES = {
  claude: [
    { model: 'claude-opus-5-5', effort: 'high', label: 'Opus 5.5' },
    { model: 'claude-opus-5-5', effort: 'medium', label: 'Opus 5.5' },
    { model: 'claude-fable-5-2', effort: 'medium', label: 'Fable 5.2' },
    { model: 'claude-fable-5-2', effort: 'high', label: 'Fable 5.2' },
  ],
  codex: [
    { model: 'gpt-6.2-astra', effort: 'high', label: 'Astra 6.2' },
    { model: 'gpt-6.2-sol', effort: 'high', label: 'Sol 6.2' },
  ],
} as const;
const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** Claude Code can report only aliases before a session starts. Keep exact-version choices then. */
export const INITIAL_CATALOG: Record<Provider, readonly CatalogModel[]> = {
  claude: [
    { model: 'claude-opus-5-5', label: 'Opus 5.5', efforts: CLAUDE_EFFORTS },
    { model: 'claude-fable-5-2', label: 'Fable 5.2', efforts: CLAUDE_EFFORTS },
    { model: 'claude-sonnet-5-5', label: 'Sonnet 5.5', efforts: CLAUDE_EFFORTS },
    { model: 'claude-haiku-5-5', label: 'Haiku 5.5', efforts: ['low', 'medium', 'high'] },
  ],
  codex: MODEL_PROFILES.codex.map(p => ({ ...p, efforts: [p.effort] })),
};
export interface CatalogModel { model: string; label: string; efforts: readonly string[] }
export type Profile = { model: string; effort: string; label: string };
export type ModelPermissions = Partial<Record<Provider, string[]>>;
export const profileId = ({ model, effort }: Pick<Profile, 'model' | 'effort'>): string => `${model}|${effort}`;
/** The pair's name in Settings and the menus ("Opus 5.5 High"); one place to swap the formatter. */
export const profileLabel = ({ model, label, effort }: Profile): string =>
  modelLabel(model.startsWith('gpt-') ? 'codex' : 'claude', model, effort, { models: [{ id: model, label }] });
/** The pairs allowed before the owner edits the list. */
export function knownProfiles(provider: Provider): Profile[] {
  return [...MODEL_PROFILES[provider]];
}
/** Use provider IDs and supported levels verbatim. Claude aliases cannot pin a session to a version. */
export function discoveredCatalog(provider: Provider, models: readonly ModelOption[]): CatalogModel[] {
  const catalog = new Map<string, CatalogModel>();
  if (provider === 'claude') {
    for (const m of INITIAL_CATALOG.claude) catalog.set(m.model, m);
  }
  for (const m of models) {
    if (!m.id || m.id.includes('|') || (provider === 'claude' && !/^claude-.*\d/.test(m.id))) continue;
    const efforts = [...new Set(m.efforts?.filter(e => e && !e.includes('|')))];
    catalog.set(m.id, { model: m.id, label: modelName(provider, m.id, { models: [m] }), efforts });
  }
  return [...catalog.values()].filter(m => m.efforts.length > 0);
}

/** On startup, ordinary settings reads can display saved pairs before the owner opens Models. */
export function savedCatalog(provider: Provider, ids?: readonly string[]): CatalogModel[] {
  const models = new Map(INITIAL_CATALOG[provider].map(m => [m.model, m]));
  for (const id of ids ?? []) {
    const [model, effort, extra] = id.split('|');
    if (!model || !effort || extra !== undefined) continue;
    const entry = models.get(model) ?? { model, label: modelName(provider, model), efforts: [] };
    if (!entry.efforts.includes(effort)) models.set(model, { ...entry, efforts: [...entry.efforts, effort] });
  }
  return [...models.values()];
}

export function catalogProfiles(catalog: readonly CatalogModel[]): Profile[] {
  return catalog.flatMap(m => m.efforts.map(effort => ({ model: m.model, effort, label: m.label })));
}

/** Saved pairs keep their order. Only a provider without a saved list gets starter choices. */
export function allowedProfiles(provider: Provider, allowed?: readonly string[], catalog: readonly CatalogModel[] = savedCatalog(provider, allowed)): Profile[] {
  const offered = catalogProfiles(catalog);
  const byId = new Map(offered.map(p => [profileId(p), p]));
  const ids = allowed ?? knownProfiles(provider).map(profileId);
  const kept = [...new Set(ids)].flatMap(id => byId.get(id) ?? []);
  if (allowed || kept.length || !offered.length) return kept;
  return [offered.find(p => p.model === offered[0]!.model && p.effort === 'high') ?? offered[0]!];
}
/** The list without `id`, and the default to switch to when `id` was it (the pair after it, else
    the one before). null when `id` is the last pair left: one always stays. */
export function removeAllowed(list: readonly string[], id: string, defaultId: string | null):
  { list: string[]; nextDefault: string | null } | null {
  const at = list.indexOf(id);
  if (at < 0 || list.length <= 1) return null;
  const next = list.filter(x => x !== id);
  return { list: next, nextDefault: defaultId === id ? (next[at] ?? next[at - 1]!) : null };
}

export function chooseProfile(
  provider: Provider, allowed: Profile[], defaults: SessionDefaults | undefined,
  request: SessionDefaults = { model: null, effort: null },
): Profile {
  const preferred = allowed.find(p => p.model === defaults?.model && p.effort === defaults.effort) ?? allowed[0];
  const candidates = allowed.filter(p => (request.model === null || p.model === request.model)
    && (request.effort === null || p.effort === request.effort));
  const result = (preferred && candidates.includes(preferred) ? preferred : candidates[0]);
  if (!result) throw new Error(`Model and thinking level not enabled for ${provider}: ${request.model ?? 'default'} / ${request.effort ?? 'default'}. Check Profile → Models.`);
  return result;
}

export function restrictOptions(provider: Provider, options: ProviderOptions, profiles: Profile[], defaults?: SessionDefaults): ProviderOptions {
  const fallback = chooseProfile(provider, profiles, defaults);
  return { ...options, models: profileModels(profiles, fallback.effort), model: fallback.model, effort: fallback.effort };
}

/** Both the launch form and an open composer use the effective default pair for this login. */
export function profileModels(profiles: Profile[], preferred: string): ModelOption[] {
  return [...new Set(profiles.map(p => p.model))].map(id => {
    const list = profiles.filter(p => p.model === id);
    return { id, label: list[0]!.label, isDefault: false, efforts: list.map(p => p.effort),
      defaultEffort: (list.find(p => p.effort === preferred) ?? list[0]!).effort };
  });
}
