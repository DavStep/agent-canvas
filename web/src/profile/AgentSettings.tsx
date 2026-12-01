import { useState } from 'react';
import { connections, configured, providerOf, usesAgentKey, AGENT_CONNECTIONS, type AgentConnection } from '../../../shared/agentConnection.ts';
import type { AccountsView } from '../../../shared/account.ts';
import { errorText } from '../preview/BrowserTab.tsx';
import { saveSettings, useSettings } from '../settings.ts';
import { Group, Row, Switch } from './rows.tsx';

export function AgentSettings({ accounts }: { accounts: AccountsView | null }) {
  const settings = useSettings();
  const [editing, edit] = useState<AgentConnection | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!settings) return null;
  const hidden = settings.hiddenBackends ?? [];
  async function save(patch: Parameters<typeof saveSettings>[0]) {
    setBusy(true); setError('');
    try { await saveSettings(patch); edit(null); setKey(''); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  return <Group title="Canvas backends" titleId="agent-settings-title">
    {connections.map(c => {
      const provider = providerOf(c), ready = configured(c, settings.agentKeys, accounts);
      const label = AGENT_CONNECTIONS[c], api = usesAgentKey(c);
      return <div key={c}><Row id={'backend-'+c} name={label} hint={ready ? 'Configured' : 'Not set up'}>
        {(api || !ready) && <button type="button" className="t-btn outline" disabled={busy} onClick={() => { edit(editing === c ? null : c); setKey(''); }}>{api && ready ? 'Replace key' : 'Set up'}</button>}
        <span id={'show-'+c}>Show in globe</span>
        <Switch labelledBy={'backend-'+c+' show-'+c} on={!hidden.includes(c)} disabled={busy}
          onChange={on => void save({ hiddenBackends: on ? hidden.filter(x => x !== c) : [...hidden, c] })} />
      </Row>
      {editing === c && (api ? <form className="pf-field-line" onSubmit={e => { e.preventDefault(); if (key.trim()) void save({ agentKey: { provider, key: key.trim() } }); }}>
        <input className="pf-input" aria-label={label+' key'} placeholder="API key · macOS Keychain" type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} />
        <button className="t-btn outline" disabled={busy || !key.trim()}>Save key</button>
      </form> : <p className="pf-quiet">{provider === 'claude' ? 'Run claude in Terminal, then enter /login.' : 'Run codex login in Terminal and sign in with ChatGPT.'}</p>)}</div>;
    })}
    {error && <p role="alert">{error}</p>}
  </Group>;
}
