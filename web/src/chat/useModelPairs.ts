import { useEffect, useMemo, useState } from 'react';
import type { AppSettings } from '../../../shared/bridge.ts';
import type { Provider } from '../../../shared/chat.ts';
import { allowedProfiles, catalogProfiles, discoveredCatalog, type Profile } from '../../../shared/modelPolicy.ts';
import { newSessionBridge } from '../bridge.ts';

/** Chat and New session read the same scoped Codex options. Never show a previous login's
    choices while a new read is pending, even if both logins share the same allowed list. */
export function useModelPairs(provider: Provider | null, agent: string | undefined, settings: AppSettings | null) {
  const query = useMemo(() => provider === 'codex' && settings?.modelCatalog ? { agent } : null,
    [provider, agent, settings]);
  const [result, setResult] = useState<{ query: typeof query; profiles: Profile[] }>();
  useEffect(() => {
    if (!query) return;
    let active = true;
    newSessionBridge.options(query.agent ? 'acp' : 'codex', query.agent).then(options => {
      if (active) setResult({ query, profiles: catalogProfiles(discoveredCatalog('codex', options.models)) });
    }, () => { if (active) setResult({ query, profiles: [] }); });
    return () => { active = false; };
  }, [query]);
  return useMemo(() => {
    if (query) return result?.query === query ? result.profiles : [];
    const catalog = provider && settings?.modelCatalog?.[provider];
    return provider && catalog ? allowedProfiles(provider, settings?.modelPermissions?.[provider], catalog) : null;
  }, [query, result, provider, settings]);
}
