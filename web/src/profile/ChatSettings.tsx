// Settings → Agents: how chats read once a turn is done (clean answers), and the communication
// rules every agent is asked to write by (shared/communicationRules.ts).
import { useEffect, useState } from 'react';
import { DEFAULT_COMMUNICATION_RULES, DEFAULT_RULES_SETTING, MAX_COMMUNICATION_RULES, type CommunicationRules } from '../../../shared/communicationRules.ts';
import { errorText } from '../preview/BrowserTab.tsx';
import { saveSettings, useSettings } from '../settings.ts';
import { Group, Row, Switch } from './rows.tsx';

export function ChatSettings() {
  const settings = useSettings();
  const saved: CommunicationRules = settings?.communicationRules ?? DEFAULT_RULES_SETTING;
  const savedText = saved.text ?? DEFAULT_COMMUNICATION_RULES;
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { if (note === null) return; const t = setTimeout(() => setNote(null), 2400); return () => clearTimeout(t); }, [note]);
  if (!settings) return null;
  const text = draft ?? savedText;
  const changed = draft !== null && draft !== savedText;
  const save = async (patch: Parameters<typeof saveSettings>[0], done: string) => {
    setSaving(true);
    setError(null);
    try { await saveSettings(patch); if (patch.communicationRules?.text !== undefined) setDraft(null); setNote(done); } catch (err) { setError(errorText(err)); } finally { setSaving(false); }
  };
  return (<>
    <Group title="Chats" titleId="chat-settings-title">
      <Row id="pf-composer-suggestions" name="Suggest a next message"
        hint="In an empty chat composer, press Tab or → to use a suggestion. Esc dismisses it.">
        <Switch labelledBy="pf-composer-suggestions" on={settings.composerSuggestions ?? true} disabled={saving}
          onChange={on => { void save({ composerSuggestions: on }, on ? 'Suggestions on' : 'Suggestions off'); }} />
      </Row>
      <Row id="pf-clean-answers" name="Show only final answers after a turn (process collapsed)"
        hint="While a turn runs you see every step. Once it ends, its narration, commands and thinking fold into one Process row above the answer. Errors, approvals and questions always stay in sight.">
        <Switch labelledBy="pf-clean-answers" on={settings.cleanAnswers ?? true} onChange={(on) => { void save({ cleanAnswers: on }, on ? 'Final answers only' : 'Showing every step'); }} />
      </Row>
    </Group>
    <Group title="Communication rules" titleId="rules-settings-title"
      hint="Added as an instruction to Claude, Codex and ACP sessions, the canvas agent and project orchestrators. Changes apply to new sessions and to chats when they next start or resume; a running turn keeps the rules it started with.">
      <Row id="pf-rules-on" name="Ask agents to follow these rules" hint="Style guidance only: it never changes permissions, approvals or safety modes.">
        <Switch labelledBy="pf-rules-on" on={saved.on} disabled={saving} onChange={(on) => { void save({ communicationRules: { on, text: saved.text } }, on ? 'Rules on' : 'Rules off'); }} />
      </Row>
      <form className="pf-setting is-stacked pf-rules" aria-label="Communication rules text" onSubmit={(e) => {
        e.preventDefault();
        void save({ communicationRules: { on: saved.on, text: text.trim() === DEFAULT_COMMUNICATION_RULES || text.trim() === '' ? null : text } }, 'Rules saved');
      }}>
        <label className="pf-setting-text" htmlFor="pf-rules-text">
          <span className="pf-setting-name">Rules</span>
          <span className="pf-quiet">Plain text, up to {MAX_COMMUNICATION_RULES.toLocaleString()} characters. Leave it empty to use the default.</span>
        </label>
        <textarea id="pf-rules-text" className="pf-textarea" value={text} rows={12} spellCheck={false} maxLength={MAX_COMMUNICATION_RULES}
          disabled={saving} onChange={(e) => setDraft(e.target.value)} />
        <span className="pf-field-line pf-rules-actions">
          <span className="pf-quiet pf-rules-count" aria-live="polite">{note ?? `${text.length.toLocaleString()} / ${MAX_COMMUNICATION_RULES.toLocaleString()}`}</span>
          <button type="button" className="t-btn outline" disabled={saving || (saved.text === null && (draft === null || draft === DEFAULT_COMMUNICATION_RULES))}
            onClick={() => { void save({ communicationRules: { on: saved.on, text: null } }, 'Reset to default'); }}>Reset to default</button>
          <button type="submit" className="t-btn outline" disabled={saving || !changed}>{saving ? 'Saving…' : 'Save rules'}</button>
        </span>
      </form>
      {error && <p className="pf-error pf-row-error" role="alert">{error}</p>}
    </Group>
  </>);
}
