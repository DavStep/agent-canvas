import { useEffect, useMemo, useState } from 'react';
import type { AppSettings } from '../../../shared/bridge.ts';
import type { Provider } from '../../../shared/chat.ts';
import { allowedProfiles, catalogProfiles, discoveredCatalog, type Profile } from '../../../shared/modelPolicy.ts';
import { newSessionBridge } from '../bridge.ts';

/** Chat and New session read the same scoped options. Never show a previous login's
    choices while a new read is pending, even if both logins share the same allowed list. */
export function useModelPairs(provider: Provider | null, agent: string | undefined, settings: AppSettings | null, apiKeyAuth = false) {
  const api = provider === 'claude' && apiKeyAuth;
  const query = useMemo(() => provider && !api && settings?.modelCatalog ? { agent, provider } : null,
    [provider, agent, settings, api]);
  const [result, setResult] = useState<{ query: typeof query; profiles: Profile[] }>();
  useEffect(() => {
    if (!query) return;
    let active = true;
    newSessionBridge.options(query.agent ? 'acp' : query.provider, query.agent).then(options => {
      if (active) setResult({ query, profiles: catalogProfiles(discoveredCatalog(query.provider, options.models)) });
    }, () => { if (active) setResult({ query, profiles: [] }); });
    return () => { active = false; };
  }, [query]);
  if (api && settings?.modelCatalog) return allowedProfiles('claude', settings.modelPermissions?.claude);
  return !query ? null : result?.query === query ? result.profiles : [];
}
