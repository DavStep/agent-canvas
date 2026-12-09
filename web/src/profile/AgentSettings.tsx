import { useState } from 'react';
import { connections, configured, providerOf, usesAgentKey, AGENT_CONNECTIONS } from '../../../shared/agentConnection.ts';
import type { AccountsView } from '../../../shared/account.ts';
import { errorText } from '../preview/BrowserTab.tsx';
import { saveSettings, useSettings } from '../settings.ts';
import type { AddKind } from './AccountCards.tsx';
import { Group, Row, Switch } from './rows.tsx';

/** Which backends the globe offers. Keys and logins are added and removed in Account (onAdd). */
export function AgentSettings({ accounts, onAdd }: { accounts: AccountsView | null; onAdd?(kind: AddKind): void }) {
  const settings = useSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!settings) return null;
  const hidden = settings.hiddenBackends ?? [];
  async function save(patch: Parameters<typeof saveSettings>[0]) {
    setBusy(true); setError('');
    try { await saveSettings(patch); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  return <Group title="Canvas backends" titleId="agent-settings-title">
    {connections.map(c => {
      const provider = providerOf(c), ready = configured(c, settings.agentKeys, accounts);
      const label = AGENT_CONNECTIONS[c], api = usesAgentKey(c);
      return <Row key={c} id={'backend-'+c} name={label} hint={ready ? 'Configured' : 'Not set up'}>
        {!ready && onAdd && <button type="button" className="t-btn outline" disabled={busy} onClick={() => onAdd({ kind: api ? 'key' : 'subscription', provider })}>Set up</button>}
        <span id={'show-'+c}>Show in globe</span>
        <Switch labelledBy={'backend-'+c+' show-'+c} on={!hidden.includes(c)} disabled={busy}
          onChange={on => void save({ hiddenBackends: on ? hidden.filter(x => x !== c) : [...hidden, c] })} />
      </Row>;
    })}
    {error && <p role="alert">{error}</p>}
  </Group>;
}
