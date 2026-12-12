// Settings → ACP agents: coding agents that speak the Agent Client Protocol (docs/acp.md). Each is
// a program on this Mac that Agent canvas starts; adding one installs nothing. Presets fill in
// Gemini CLI and the Claude Code and Codex adapters; a custom agent takes any command. Whether
// each command is on this Mac is read with the settings and shown beside it.
import { loginLabel, routedAccount, type AccountsView } from '../../../shared/account.ts';
import { useState } from 'react';
import {
  ACP_ICONS, ACP_PRESETS, acpAgentConfig, acpAgentProblem, agentIdFor, argsLine, parseArgs, parseEnvLines, showsInOwnerPicker,
  type AcpAgentConfig, type AcpAgentView, type AcpIcon,
} from '../../../shared/acp.ts';
import { Picker } from '../chat/Composer.tsx';
import { errorText } from '../preview/BrowserTab.tsx';
import { saveSettings, useSettings } from '../settings.ts';
import { Group } from './rows.tsx';

const commandLine = (a: AcpAgentConfig): string => [a.command, argsLine(a.args)].filter((s) => s !== '').join(' ');

interface Draft { name: string; command: string; args: string; env: string; icon: AcpIcon }
const EMPTY: Draft = { name: '', command: '', args: '', env: '', icon: 'agent' };

function Status({ agent }: { agent: AcpAgentView }) {
  if (agent.path !== null) return <span className="acp-status is-found" title={agent.path}><i aria-hidden="true" />Adapter installed</span>;
  return (
    <span className="acp-status is-missing">
      <i aria-hidden="true" />Not installed{agent.install ? <> · <code>{agent.install}</code></> : ` · \`${agent.command}\` is not on this Mac's PATH`}
    </span>
  );
}

export function AcpSettings({ accounts }: { accounts: AccountsView | null }) {
  const settings = useSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!settings) return null;
  const agents = settings.acpAgents;
  const taken = agents.map((a) => a.id);
  const presets = settings.acpPresets.filter((p) => !agents.some((a) => a.id === p.id || a.command === p.command));

  const save = async (next: AcpAgentConfig[]): Promise<boolean> => {
    setSaving(true);
    setError(null);
    try {
      await saveSettings({ acpAgents: next.map(acpAgentConfig) });
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setSaving(false);
    }
  };
  const addCustom = async () => {
    if (!draft) return;
    let agent: AcpAgentConfig;
    try {
      agent = { id: agentIdFor(draft.name, taken), name: draft.name.trim(), command: draft.command.trim(), args: parseArgs(draft.args), env: parseEnvLines(draft.env), icon: draft.icon };
    } catch (err) { setError(errorText(err)); return; }
    const problem = acpAgentProblem(agent);
    if (problem) { setError(problem); return; }
    if (await save([...agents, agent])) setDraft(null);
  };

  return (
    <Group className="acp" label="ACP agents" title="ACP agents"
      hint="Connect local tools that use the Agent Client Protocol. Claude and Codex also have built-in connections.">
      {agents.length > 0 && <h5 className="acp-subtitle">Configured agents</h5>}
      {agents.map((a) => (
        <div key={a.id} className="pf-setting acp-row">
          <div className="pf-setting-text acp-what">
            <span className="acp-name pf-setting-name">{a.name}</span>
            <code className="acp-cmd" title={commandLine(a)}>{commandLine(a)}</code>
            <Status agent={a} />
            {accounts?.adapterRoutes?.[a.id] && <span className="pf-quiet">
              {accounts.adapterRoutes[a.id]?.profileId ? 'Profile' : 'This Mac’s login'} · {loginLabel(routedAccount(accounts, accounts.adapterRoutes[a.id]))}
            </span>}
            {agents.some(other => other.id !== a.id && other.name === a.name) && <code className="acp-cmd">ID · {a.id}</code>}
          </div>
          <span className="pf-controls">
            <label className="acp-visibility">
              <input type="checkbox" checked={showsInOwnerPicker(a)} disabled={saving}
                aria-label={`Show ${a.name} in New session`}
                onChange={(e) => { void save(agents.map((agent) => agent.id === a.id ? { ...agent, showInNewSession: e.target.checked } : agent)); }} />
              Show in New session
            </label>
            <button type="button" className="t-btn ghost pf-small" disabled={saving} aria-label={`Remove ${a.name}`}
              onClick={() => { void save(agents.filter((x) => x.id !== a.id)); }}>Remove</button>
          </span>
        </div>
      ))}
      <h5 className="acp-subtitle">Add an agent</h5>
      {presets.map((p) => {
        const note = ACP_PRESETS.find((x) => x.id === p.id)?.note ?? '';
        return (
          <div key={p.id} className="pf-setting acp-row is-preset">
            <div className="pf-setting-text acp-what">
              <span className="acp-name pf-setting-name">{p.name}</span>
              {p.path === null
                ? <span className="acp-status is-missing"><i aria-hidden="true" />Not installed{p.install && <> · <code>{p.install}</code></>}</span>
                : note && <span className="pf-quiet">{note}</span>}
            </div>
            <button type="button" className="t-btn outline pf-small" disabled={saving} aria-label={`Add ${p.name}`}
              title={`${note}${p.path === null && p.install ? ` Not installed yet: ${p.install}` : ''}`.trim() || undefined}
              onClick={() => { void save([...agents, { ...acpAgentConfig(p), id: agentIdFor(p.id, taken) }]); }}>
              Add
            </button>
          </div>
        );
      })}
      {draft === null ? (
        <div className="pf-setting acp-row">
          <div className="pf-setting-text">
            <span className="pf-setting-name">Custom agent</span>
            <span className="pf-quiet">Any command on this Mac that speaks ACP.</span>
          </div>
          <button type="button" className="t-btn outline pf-small" disabled={saving} aria-label="Custom agent…"
            onClick={() => { setError(null); setDraft(EMPTY); }}>Add…</button>
        </div>
      ) : (
        <form className="pf-setting is-stacked acp-form" aria-label="Custom ACP agent" onSubmit={(e) => { e.preventDefault(); void addCustom(); }}>
          <span className="pf-setting-name">Custom agent</span>
          <label><span className="ms-label">Name</span>
            <input value={draft.name} placeholder="My agent" spellCheck={false} disabled={saving} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <label><span className="ms-label">Command</span>
            <input value={draft.command} placeholder="my-agent or /path/to/agent" spellCheck={false} autoCapitalize="off" disabled={saving}
              onChange={(e) => setDraft({ ...draft, command: e.target.value })} /></label>
          <label><span className="ms-label">Arguments</span>
            <input value={draft.args} placeholder="--acp" spellCheck={false} autoCapitalize="off" disabled={saving} onChange={(e) => setDraft({ ...draft, args: e.target.value })} /></label>
          <label><span className="ms-label">Environment</span>
            <textarea rows={2} value={draft.env} placeholder="NAME=value, one per line" spellCheck={false} disabled={saving}
              onChange={(e) => setDraft({ ...draft, env: e.target.value })} /></label>
          <div className="acp-form-bar">
            <span className="ms-label">Character</span>
            <Picker label="Character" value={draft.icon} options={ACP_ICONS} disabled={saving}
              onChange={(icon) => setDraft({ ...draft, icon: icon as AcpIcon })} />
            <span className="acp-spacer" />
            <button type="button" className="t-btn ghost" disabled={saving} onClick={() => { setDraft(null); setError(null); }}>Cancel</button>
            <button type="submit" className="t-btn outline" disabled={saving || draft.name.trim() === '' || draft.command.trim() === ''}>
              {saving ? 'Saving…' : 'Add agent'}
            </button>
          </div>
        </form>
      )}
      {error && <p className="pf-error pf-row-error" role="alert">{error}</p>}
    </Group>
  );
}
