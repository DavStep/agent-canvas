import { useCallback, useEffect, useRef, useState } from 'react';
import { loginLabel, type AccountsView } from '../../../shared/account.ts';
import type { RuntimeView } from '../../../shared/runtimes.ts';
import { profileBridge } from '../bridge.ts';
import { errorText } from '../preview/BrowserTab.tsx';
import { Group, Row } from './rows.tsx';

const key = (r: RuntimeView) => r.provider + '-' + r.scope;

export function useRuntimeSettings() {
  const [rows, setRows] = useState<RuntimeView[] | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++generation.current;
    setChecking(true);
    try {
      const list = await profileBridge.nativeRuntimes();
      if (generation.current === id) { setRows(list); setError(''); }
    } catch (err) { if (generation.current === id) { setRows(null); setError(errorText(err)); } }
    finally { if (generation.current === id) setChecking(false); }
  }, []);
  useEffect(() => {
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { generation.current++; window.removeEventListener('focus', refresh); };
  }, [refresh]);
  const update = async (r: RuntimeView) => {
    if (!r.path) return;
    const id = key(r);
    setBusy(id);
    setNotes(prev => ({ ...prev, [id]: '' }));
    let note: string;
    try { note = await profileBridge.updateRuntime(r.provider, r.scope, r.path, r.manager, r.availability.state === 'available' ? r.availability.target : null); }
    catch (err) { note = errorText(err); }
    setNotes(prev => ({ ...prev, [id]: note }));
    await refresh();
    setBusy('');
  };
  return { rows, error, checking, busy, notes, refresh, update };
}

export function RuntimeSettings({ accounts, runtime }: { accounts: AccountsView | null; runtime: ReturnType<typeof useRuntimeSettings> }) {
  const { rows, error, checking, busy, notes, refresh, update } = runtime;
  return <Group title="Native runtimes">
    {error && <p className="pf-error" role="alert">{error} <button className="t-btn ghost" onClick={refresh}>Retry</button></p>}
    {!error && !rows && <p className="pf-quiet" role="status">Checking installed versions and releases…</p>}
    {rows?.map(r => {
      const title = r.provider === 'codex' ? 'Codex CLI' : 'Claude Code';
      const id = key(r);
      const host = r.manager === 'Bundled with Agent canvas';
      const status = r.availability.state === 'available' ? 'Update available · ' + (host ? 'Agent canvas ' : '') + r.availability.target
        : r.availability.state === 'current' ? (host ? 'Agent canvas · No update available' : 'No update available') : r.availability.reason;
      const label = r.action === 'chatgpt' ? 'Check in ChatGPT' : r.action === 'canvas' ? 'Update Agent canvas' : 'Update';
      return <Row key={id} name={<>{title} {r.version && <small>{r.version}</small>}</>}
        hint={<><span>{r.scope === 'canvas' ? 'Canvas · This Mac’s login · ' + loginLabel(accounts?.[r.provider]) : 'Terminal'}</span>
          <br /><span title={r.path ?? undefined}>{r.manager}{r.path && !r.version ? ' · version unavailable' : ''}</span>
          <span className="runtime-result">{checking ? 'Checking availability…' : status}</span>
          {notes[id] && <span className="runtime-result" role="status">{notes[id]}</span>}</>}>
        {r.availability.state === 'unknown' && <button type="button" className="t-btn outline pf-small" disabled={!!busy || checking}
          aria-label={'Retry check for ' + title + ' (' + r.scope + ')'} onClick={() => void refresh()}>Retry</button>}
        {r.action && <button type="button" className="t-btn outline pf-small" disabled={!!busy || checking || !!error}
          aria-label={label + ' for ' + title + ' (' + r.scope + ')'} onClick={() => void update(r)}>{busy === id ? 'Working…' : label}</button>}
      </Row>;
    })}
  </Group>;
}
