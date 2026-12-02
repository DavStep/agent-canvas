import { useEffect, useRef, useState } from 'react';
import type { SessionView } from '../../../shared/types.ts';
import { titleOf } from '../briefing.ts';
import { openExternal } from '../bridge.ts';
import { readSebasLink, SEBAS_LINK_KEY, sebasContext, sebasLink } from './sebas.ts';

export function OpenSebas({ sessions }: { sessions: readonly SessionView[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [visible, setVisible] = useState(false);
  const [link, setLink] = useState(readSebasLink);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const context = visible && selected.size ? sebasContext(sessions, selected) : '';
  useEffect(() => { if (visible && !dialog.current?.open) dialog.current?.showModal(); }, [visible]);

  async function open(copy: boolean) {
    const url = sebasLink(link);
    if (!url) { setNotice('Paste your personal ChatGPT Dot link first.'); return; }
    setBusy(true);
    setNotice('');
    try {
      try { localStorage.setItem(SEBAS_LINK_KEY, url); } catch { /* opening does not require storage */ }
      if (copy) {
        try { await navigator.clipboard.writeText(context); }
        catch { setNotice('Could not copy. Select and copy the preview, or open without copying.'); return; }
      }
      try { await openExternal(url); }
      catch { setNotice(copy ? 'Context copied, but ChatGPT did not open.' : 'Could not open ChatGPT.'); return; }
      dialog.current?.close();
    } finally { setBusy(false); }
  }

  return <>
    <button type="button" className="t-btn outline sebas-shortcut" aria-haspopup="dialog" onClick={() => {
      setLink(readSebasLink()); setSelected(new Set()); setNotice(''); setVisible(true);
    }}>Open Sebas</button>
    <dialog ref={dialog} className="ns sebas-dialog" aria-labelledby="sebas-title" onClose={() => setVisible(false)}>
      {visible && <div className="ns-panel sebas-panel">
        <header className="ns-head">
          <h2 id="sebas-title">Open Sebas</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => dialog.current?.close()}>×</button>
        </header>
        <p>Open your existing Dot chat in ChatGPT. Nothing is sent from Canvas.</p>
        <label className="sebas-field">Personal Dot link
          <input type="url" placeholder="Paste your Dot link from ChatGPT" value={link} onChange={e => setLink(e.target.value)} />
        </label>
        {sessions.length > 0 && <>
          <fieldset className="sebas-sessions">
            <legend>Sessions to include (optional)</legend>
            {sessions.map(s => <label key={s.id}>
              <input type="checkbox" checked={selected.has(s.id)} onChange={e => {
                const checked = e.target.checked;
                setSelected(current => { const next = new Set(current); if (checked) next.add(s.id); else next.delete(s.id); return next; });
              }} />
              <span>{titleOf(s)} <small>· {s.provider}</small></span>
            </label>)}
          </fieldset>
          {context && <label className="sebas-field">Clipboard preview
            <textarea readOnly value={context} rows={Math.min(5, selected.size + 1)} />
          </label>}
        </>}
        {notice && <p role="status">{notice}</p>}
        <footer className="ns-foot">
          <button type="button" className="t-btn outline" disabled={busy} onClick={() => void open(false)}>Open chat</button>
          <button type="button" className="t-btn outline" disabled={!context || busy} onClick={() => void open(true)}>Copy &amp; open</button>
        </footer>
      </div>}
    </dialog>
  </>;
}
