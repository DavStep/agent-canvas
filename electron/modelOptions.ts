import type { ChatSettings } from '../server/sessionsFile.ts';
import type { SessionView } from '../shared/types.ts';
import type { ChatEngine } from '../server/engines/engine.ts';
import type { SettingsFile } from '../server/settingsFile.ts';
import { adapterPairs } from '../shared/acp.ts';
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

/** Settings owns the provider-wide allowlist. Each Codex login supplies its own capabilities.
    Only the native catalog is kept for Settings. Never seed a named login from that cache. */
export function modelOptions(all: Record<SessionProvider, Pick<ChatEngine, 'options'>>, settings: Pick<SettingsFile, 'get'>, policyOn: boolean) {
  const catalogs: Partial<Record<Provider, CatalogModel[]>> = {};
  const catalogErrors: Partial<Record<Provider, string>> = {};
  const catalog = (provider: Provider) => catalogs[provider] ?? savedCatalog(provider, settings.get().modelPermissions?.[provider]);
  const profiles = (provider: Provider, raw?: ProviderOptions) => allowedProfiles(provider, settings.get().modelPermissions?.[provider],
    raw ? discoveredCatalog(provider, raw.models) : catalog(provider));
  const modelReads = { claude: 0, codex: 0 };
  const appliedRead = { claude: 0, codex: 0 };
  const providerOptions = async (provider: Provider, refresh = false) => {
    const revision = ++modelReads[provider];
    try {
      const raw = await all[provider].options(undefined, refresh);
      if (policyOn && revision > appliedRead[provider]) {
        appliedRead[provider] = revision;
        catalogs[provider] = discoveredCatalog(provider, raw.models);
        delete catalogErrors[provider];
      }
      return raw;
    } catch (err) {
      if (revision >= appliedRead[provider]) {
        appliedRead[provider] = revision;
        catalogErrors[provider] = `Couldn’t read ${provider === 'codex' ? 'Codex' : 'Claude'} models. Reopen Models to retry.`;
      }
      throw err;
    }
  };
  const pairsFor = (agent?: string) => adapterPairs(settings.get().acpAgents.find(a => a.id === agent));
  const liveProfiles = async (provider: Provider, agent?: string, sending = true) => {
    if (provider === 'codex') {
      if (!agent) return profiles(provider, await providerOptions(provider, true));
      if (pairsFor(agent) !== provider) throw new Error('Choose a connected Codex profile.');
      return profiles(provider, await all.acp.options(agent));
    }
    if (sending && !catalogs[provider]) await providerOptions(provider);
    return profiles(provider);
  };
  const optionsFor = async (provider: SessionProvider, agent?: string): Promise<ProviderOptions> => {
    const pairs = provider === 'acp' ? pairsFor(agent) : provider;
    const raw = provider === 'acp' ? await all.acp.options(agent) : await providerOptions(provider, provider === 'codex');
    if (!policyOn || !pairs) return provider === 'acp' ? raw : applyDefaults(raw, settings.get().defaults[provider]);
    const allowed = provider === 'acp' && pairs === 'claude' ? await liveProfiles('claude') : profiles(pairs, raw);
    return restrictOptions(pairs, raw, allowed, settings.get().defaults[pairs]);
  };
  const resolved = async (provider: Provider, model: string | null, effort: string | null, agent?: string) =>
    chooseProfile(provider, await liveProfiles(provider, agent), settings.get().defaults[provider], { model, effort });
  return { catalog, catalogErrors, providerOptions, pairsFor, liveProfiles, optionsFor, resolved };
}
