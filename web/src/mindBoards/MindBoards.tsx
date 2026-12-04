import { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { BoardSummary, MindBoard } from '../../../shared/mindBoards.ts';
import { BoardEditor } from './BoardEditor.tsx';
import './mindBoards.css';

import { errorText } from '../preview/BrowserTab.tsx';

export function MindBoards({ root, revision }: { root: string; revision: number }) {
  const [list, setList] = useState<BoardSummary[] | null>(null);
  const [board, setBoard] = useState<MindBoard | null>(null);
  const [removing, setRemoving] = useState<BoardSummary | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    let live = true;
    window.canvas!.listMindBoards(root).then(items => { if (live) { setList(items); setError(''); } }, e => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [root, revision, refresh]);
  async function open(id?: string) {
    if (busy) return;
    opener.current = document.activeElement as HTMLElement;
    setBusy(true);
    try {
      const current = id ? await window.canvas!.readMindBoard(root, id)
        : await window.canvas!.updateMindBoard(root, { id: crypto.randomUUID(), name });
      setBoard(current); setCreating(false); setName(''); setError('');
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  return <section className="mb-library" aria-label="Mind boards">
    <h3>Mind boards</h3>
    {creating ? <form onSubmit={e => { e.preventDefault(); void open(); }}>
      <input autoFocus required aria-label="Board name" placeholder="Board name" maxLength={100} value={name} onChange={e => setName(e.target.value)} />
      <button disabled={busy || !name.trim()}>Create</button>
      <button type="button" onClick={() => setCreating(false)}>Cancel</button>
    </form> : <button className="mb-new" disabled={busy} onClick={() => setCreating(true)}>＋ New board</button>}
    {error && <p role="alert">{error}</p>}
    {list?.length === 0 && !creating && <p>Connect text, images and videos from your Mac.</p>}
    {list?.map(b => <div key={b.id} className="mb-entry-row">
      <button disabled={busy} className="mb-entry" onClick={() => void open(b.id)}>{b.name}</button>
      <button className="mb-trash" aria-label={'Delete board ' + b.name} title="Delete board" disabled={busy} onClick={() => setRemoving(b)}>
        <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11M6 4V2.5h4V4M4 4.5l.7 9h6.6l.7-9M6.5 6.5l.3 5M9.5 6.5l-.3 5" /></svg>
      </button>
    </div>)}
    {removing && <div className="mb-confirm"><p>Delete “{removing.name}” and its media copies?</p>
      <button disabled={busy} onClick={async () => {
        setBusy(true);
        try { await window.canvas!.removeMindBoard(root, removing.id); setRemoving(null); setRefresh(v => v + 1); }
        catch (err) { setError(errorText(err)); } finally { setBusy(false); }
      }}>Delete board</button> <button disabled={busy} onClick={() => setRemoving(null)}>Cancel</button>
    </div>}
    {board && createPortal(<BoardEditor initial={board} root={root} onClose={() => {
      setBoard(null); setRefresh(v => v + 1);
      requestAnimationFrame(() => (opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>('.mb-new'))?.focus());
    }} />, document.body)}
  </section>;
}
