import { adapterLogin, showsInNewSession, type AcpAgentConfig } from '../shared/acp.ts';
import { isBlockingBanner, SIGNED_OUT_BANNER } from '../shared/banners.ts';
import type { ProviderOptions } from '../shared/bridge.ts';
import type { Provider, SessionProvider } from '../shared/chat.ts';

// Keep account data, config paths, raw provider errors and free-form labels out
// of the catalog. An adapter without an identifiable login is not a substitute.
type Source = {
  agents(): readonly AcpAgentConfig[];
  permissions(): unknown;
  banner?(provider: SessionProvider): string | null | undefined;
  verify(request: { provider: SessionProvider; agent?: string; loginBinding?: string }): Promise<string | undefined>;
  options(provider: SessionProvider, agent?: string): Promise<ProviderOptions>;
};
const unavailable = (reason: string) => ({
  models: [], model: null, effort: null, modes: [], mode: '', unavailable: reason,
});
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

export function workerProfiles(source: Source) {
  const options = async (provider: SessionProvider, agent?: string): Promise<ProviderOptions & { unavailable?: string }> => {
    const config = () => source.agents().find(a => a.id === agent);
    const selected = provider === 'acp' ? config() : undefined;
    if (provider === 'acp' && (!selected || !showsInNewSession(selected))) return unavailable('Profile unavailable for workers.');
    const banner = source.banner?.(provider);
    if (banner === SIGNED_OUT_BANNER) return unavailable('Signed out. Check this login in Account.');
    if (banner && isBlockingBanner(banner)) return unavailable('Worker provider unavailable. Check Account.');
    const binding = JSON.stringify(selected);
    const policy = JSON.stringify(source.permissions());
    const scoped = !selected || !!adapterLogin(selected);
    try {
      const loginBinding = scoped ? await source.verify({ provider, agent }) : undefined;
      if (scoped && !loginBinding) return unavailable('Login could not be verified.');
      if (selected && binding !== JSON.stringify(config())) return unavailable('Profile changed. Refresh profiles.');
      const result = await source.options(provider, agent);
      if (loginBinding && await source.verify({ provider, agent, loginBinding }) !== loginBinding)
        return unavailable('Login changed. Refresh profiles.');
      if (selected && binding !== JSON.stringify(config())) return unavailable('Profile changed. Refresh profiles.');
      if (policy !== JSON.stringify(source.permissions())) return unavailable('Enabled models changed. Refresh profiles.');
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message === 'This profile is signed out. Choose a connected profile in New session.')
        return unavailable('Signed out. Check this login in Account.');
      if (message.startsWith('Model and thinking level not enabled for '))
        return unavailable('No enabled model and effort pair for this login. Check Models.');
      return unavailable('Could not verify this profile or its models. Check Account and Models.');
    }
  };
  const list = async (filter?: Provider) => {
    const snapshot = () => JSON.stringify([source.agents(), source.permissions()]);
    const before = snapshot();
    const routes: { provider: Provider; agent?: string }[] = [{ provider: 'claude' }, { provider: 'codex' }];
    for (const config of source.agents()) {
      const login = adapterLogin(config);
      if (login?.directory && showsInNewSession(config) && identifier.test(config.id))
        routes.push({ provider: login.provider, agent: config.id });
    }
    const profiles = await Promise.all(routes.filter(r => !filter || filter === r.provider).map(async ({ provider, agent }) => {
      const result = await options(agent ? 'acp' : provider, agent);
      const pairs = result.models.flatMap(m => !identifier.test(m.id) ? [] :
        (m.efforts ?? []).filter(e => identifier.test(e)).map(effort => ({ model: m.id, effort })));
      return { provider: agent ? 'acp:' + agent : provider, family: provider, pairs,
        ...(!pairs.length && { unavailable: result.unavailable ?? 'No enabled model and effort pair for this login. Check Models.' }) };
    }));
    if (snapshot() !== before) throw new Error('Worker configuration changed. Refresh profiles.');
    return profiles;
  };
  return { list, options };
}
