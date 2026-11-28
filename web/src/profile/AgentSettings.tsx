import { useState } from 'react';
import { AGENT_CONNECTIONS, isAgentConnection, type AgentConnection } from '../../../shared/agentConnection.ts';
import { Picker } from '../chat/Composer.tsx';
import { errorText } from '../preview/BrowserTab.tsx';
import { saveSettings, useSettings } from '../settings.ts';
import { Group, Row } from './rows.tsx';

const connections = Object.entries(AGENT_CONNECTIONS).map(([id, label]) => ({ id, label }));

export function AgentSettings() {
  const settings = useSettings();
  const [choice, setChoice] = useState<AgentConnection | null>(null);
  const [key, setKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!settings) return null;
  const connection = choice ?? settings.agentConnection;
  const provider = connection === 'codex-api' ? 'codex' : 'claude';
  const usesKey = connection !== 'claude-login';
  const savedKey = settings.agentKeys[provider];
  const keyLabel = provider === 'codex' ? 'OpenAI API key' : 'Anthropic API key';
  const changed = connection !== settings.agentConnection || key.trim() !== '';
  const saveButton = (
    <button type="submit" className="t-btn outline" disabled={saving || !changed || (usesKey && !savedKey && !key.trim())}>
      {saving ? 'Saving…' : 'Save connection'}
    </button>
  );
  return (
    <Group title="Canvas agent" titleId="agent-settings-title">
      <form className="agent-settings" aria-label="Canvas agent settings" onSubmit={async e => {
        e.preventDefault();
        setSaving(true);
        setError(null);
        try {
          await saveSettings({ agentConnection: connection, ...(usesKey && key.trim() ? { agentKey: { provider, key: key.trim() } } : {}) });
          setKey('');
          setChoice(null);
        } catch (err) { setError(errorText(err)); }
        finally { setSaving(false); }
      }}>
        <Row id="agent-connection" name="Connection" hint="Used for new canvas agent conversations.">
          <span className="pf-controls">
            {!usesKey && changed && saveButton}
            <Picker label="Canvas agent connection" value={connection} options={connections} disabled={saving} push
              onChange={id => { if (isAgentConnection(id)) { setChoice(id); setKey(''); setError(null); } }} />
          </span>
        </Row>
        {usesKey && <div className="pf-setting is-stacked">
          <label className="pf-setting-text" htmlFor="agent-key">
            <span className="pf-setting-name">{keyLabel}</span>
            <span className="pf-quiet">Stored in macOS Keychain. Usage is billed to your {provider === 'codex' ? 'OpenAI' : 'Anthropic'} API account.</span>
          </label>
          <span className="pf-field-line">
            <input id="agent-key" className="pf-input" type="password" aria-label={keyLabel} value={key} autoComplete="off" spellCheck={false} disabled={saving}
              placeholder={savedKey ? 'Key saved · enter a replacement' : 'Paste API key'} onChange={e => setKey(e.target.value)} />
            {saveButton}
          </span>
        </div>}
        {error && <p className="pf-error pf-row-error" role="alert">{error}</p>}
      </form>
    </Group>
  );
}
