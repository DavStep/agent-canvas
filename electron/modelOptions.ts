import type { ChatSettings } from '../server/sessionsFile.ts';
import type { SessionView } from '../shared/types.ts';
import type { ChatEngine } from '../server/engines/engine.ts';
import type { SettingsFile } from '../server/settingsFile.ts';
import { adapterLogin, adapterPairs } from '../shared/acp.ts';
import type { ProviderOptions } from '../shared/bridge.ts';
import type { Provider, SessionProvider } from '../shared/chat.ts';
import { allowedProfiles, discoveredCatalog, savedCatalog, type CatalogModel, chooseProfile, restrictOptions } from '../shared/modelPolicy.ts';
import { applyDefaults } from '../shared/settings.ts';

// A transcript can still show the previous model after a next-turn change.
export function withSavedEffort<T extends Pick<SessionView, 'provider' | 'model' | 'effort'>>(
  card: T, saved: Pick<ChatSettings, 'model' | 'effort'>,
): T {
  if (card.effort || card.provider === 'acp' || !card.model || card.model !== saved.model || !saved.effort) return card;
  return { ...card, effort: saved.effort };
}

/** Only Settings combines Claude logins. Menus and launch validation always use
 * a fresh, scoped read. Never treat a previous chat's aliases as capabilities. */
export function modelOptions(all: Record<SessionProvider, Pick<ChatEngine, 'options'>>, settings: Pick<SettingsFile, 'get'>, policyOn: boolean) {
  const catalogs: Partial<Record<Provider, CatalogModel[]>> = {};
  const catalogErrors: Partial<Record<Provider, string>> = {};
  const catalog = (provider: Provider) => catalogs[provider] ?? (provider === 'claude' ? [] : savedCatalog(provider, settings.get().modelPermissions?.[provider]));
  const profiles = (provider: Provider, raw: ProviderOptions) => allowedProfiles(provider, settings.get().modelPermissions?.[provider],
    discoveredCatalog(provider, raw.models));
  let claudeRevision = 0;
  let codexRead = 0;
  let appliedRead = 0;
  const providerOptions = async (provider: Provider, refresh = false) => {
    if (provider === 'claude') return all.claude.options(undefined, policyOn);
    const revision = ++codexRead;
    try {
      const raw = await all[provider].options(undefined, refresh);
      if (policyOn && revision > appliedRead) {
        appliedRead = revision;
        catalogs[provider] = discoveredCatalog(provider, raw.models);
        delete catalogErrors[provider];
      }
      return raw;
    } catch (err) {
      if (revision >= appliedRead) {
        appliedRead = revision;
        catalogErrors[provider] = 'Couldn’t read Codex models. Reopen Models to retry.';
      }
      throw err;
    }
  };
  const pairsFor = (agent?: string) => adapterPairs(settings.get().acpAgents.find(a => a.id === agent));
  const invalidateClaude = () => {
    ++claudeRevision;
    delete catalogs.claude;
    delete catalogErrors.claude;
  };
  const refreshClaude = async () => {
    invalidateClaude();
    const revision = claudeRevision;
    const agents = settings.get().acpAgents.filter(a => adapterLogin(a)?.provider === 'claude');
    const results = await Promise.allSettled([providerOptions('claude'), ...agents.map(a => all.acp.options(a.id, true))]);
    if (revision !== claudeRevision) return;
    const current = settings.get().acpAgents.filter(a => adapterLogin(a)?.provider === 'claude');
    if (JSON.stringify(current) !== JSON.stringify(agents)) return;
    catalogs.claude = discoveredCatalog('claude', results.flatMap(r => r.status === 'fulfilled' ? r.value.models : []));
    if (!catalogs.claude.length) catalogErrors.claude = results.some(r => r.status === 'rejected')
      ? 'Couldn’t read Claude models. Reopen Models to retry.'
      : 'No signed-in Claude profile reported models with thinking levels.';
  };
  const scopedProfiles = (provider: Provider, raw: ProviderOptions, agent?: string) => {
    const config = settings.get().acpAgents.find(a => a.id === agent);
    if (agent && adapterPairs(config) !== provider) throw new Error('The login changed. Choose the profile again.');
    // A custom adapter can override the executable or backend. Do not probe or
    // rewrite it, and do not import another account’s discovery results.
    if (provider === 'claude' && config && !adapterLogin(config)) return allowedProfiles(provider, settings.get().modelPermissions?.claude);
    return profiles(provider, raw);
  };
  const liveProfiles = async (provider: Provider, agent?: string, apiKeyAuth = false) => {
    // The separate coordinator API key must never depend on a subscription login.
    if (provider === 'claude' && apiKeyAuth && !agent) return allowedProfiles('claude', settings.get().modelPermissions?.claude);
    if (agent && pairsFor(agent) !== provider) throw new Error('Choose a connected profile.');
    const raw = agent ? await all.acp.options(agent) : await providerOptions(provider, true);
    return scopedProfiles(provider, raw, agent);
  };
  const optionsFor = async (provider: SessionProvider, agent?: string, apiKeyAuth = false): Promise<ProviderOptions> => {
    if (policyOn && provider === 'claude' && apiKeyAuth && !agent) {
      return restrictOptions(provider, { models: [], model: null, effort: null, modes: [], mode: '' },
        await liveProfiles(provider, undefined, true), settings.get().defaults.claude);
    }
    const pairs = provider === 'acp' ? pairsFor(agent) : provider;
    const raw = provider === 'acp' ? await all.acp.options(agent) : await providerOptions(provider, provider === 'codex');
    if (!policyOn || !pairs) return provider === 'acp' ? raw : applyDefaults(raw, settings.get().defaults[provider]);
    return restrictOptions(pairs, raw, scopedProfiles(pairs, raw, agent), settings.get().defaults[pairs]);
  };
  const resolved = async (provider: Provider, model: string | null, effort: string | null, agent?: string, apiKeyAuth = false) =>
    chooseProfile(provider, await liveProfiles(provider, agent, apiKeyAuth), settings.get().defaults[provider], { model, effort });
  return { catalog, catalogErrors, providerOptions, refreshClaude, invalidateClaude, pairsFor, liveProfiles, optionsFor, resolved };
}
