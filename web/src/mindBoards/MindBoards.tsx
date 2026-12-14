import { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { BoardSummary } from '../../../shared/mindBoards.ts';
import { loadEditor, type OpenBoard } from './loadEditor.ts';
import './mindBoards.css';

import { errorText } from '../preview/BrowserTab.tsx';

export function MindBoards({ root, revision }: { root: string; revision: number }) {
  const [list, setList] = useState<BoardSummary[] | null>(null);
  const [opened, setBoard] = useState<OpenBoard | null>(null);
  const [removing, setRemoving] = useState<BoardSummary | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const opener = useRef<HTMLElement | null>(null);
  // A board shown or hidden on the canvas, or changed by an agent, updates the list here too.
  useEffect(() => window.canvas?.onMindBoard?.(() => setRefresh(v => v + 1)), []);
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
      const current = await loadEditor(id ? window.canvas!.readMindBoard(root, id)
        : window.canvas!.updateMindBoard(root, { id: crypto.randomUUID(), name }));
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
    {list?.length === 0 && !creating && <p>Boards sit in this project’s zone on the canvas: screenshots, components and notes, edited in place.</p>}
    {list?.map(b => <div key={b.id} className="mb-entry-row">
      <button disabled={busy} className="mb-entry" onClick={() => void open(b.id)}>{b.name}
        {b.tile?.shown === false && <small> · hidden</small>}</button>
      <button className="mb-trash" aria-pressed={b.tile?.shown !== false} aria-label={`Show ${b.name} on the board`}
        title={b.tile?.shown === false ? 'Show on the board' : 'Hide from the board'} disabled={busy}
        onClick={() => { void window.canvas!.setMindBoardTile(root, b.id, { shown: b.tile?.shown === false }).catch(e => setError(errorText(e))); }}>
        <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4Z" />
          {b.tile?.shown === false ? <path d="M3 13 13 3" /> : <circle cx="8" cy="8" r="1.8" />}</svg>
      </button>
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
    {opened && createPortal(<opened.BoardEditor initial={opened.board} root={root} onClose={() => {
      setBoard(null); setRefresh(v => v + 1);
      requestAnimationFrame(() => (opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>('.mb-new'))?.focus());
    }} />, document.body)}
  </section>;
}
