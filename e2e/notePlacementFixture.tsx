// Browser-only component fixture. Storage and the native image bridge are supplied by the test.
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { validate } from '../electron/ipc.ts';
import { applyLayoutOp } from '../server/layoutOps.ts';
import { withCleanNotes } from '../shared/boardNotes.ts';
import type { Layout, LayoutOp } from '../shared/types.ts';
import { useBoardUndo } from '../web/src/board/useBoardUndo.ts';
import { UndoToast } from '../web/src/components/UndoToast.tsx';
import { useBoardItems } from '../web/src/board/useBoardItems.tsx';
import { usePanZoom } from '../web/src/canvas/usePanZoom.ts';
import { useBoardNotes } from '../web/src/notes/useBoardNotes.tsx';

function Board() {
  const workspace = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const view = usePanZoom(workspace);
  const [layout, setLayout] = useState<Layout>(() => withCleanNotes(JSON.parse(localStorage.getItem('layout')!)));
  const send = async (op: LayoutOp) => {
    setLayout(current => {
      const next = applyLayoutOp(current, validate.layoutOp(op));
      localStorage.setItem('layout', JSON.stringify(next));
      return next;
    });
  };
  const undo = useBoardUndo();
  const options = { offerUndo: undo.offer, workspace, view, layout, send, search: null };
  const notes = useBoardNotes({ ...options, onOpenUsage() {} });
  const items = useBoardItems(options);
  useEffect(() => view.watch(t => {
    board.current!.style.transform = `translate(${t.x}px, ${t.y}px) scale(${t.k})`;
  }), [view]);
  return <><div ref={workspace} className="workspace" style={{ width: '70vw', height: '100vh' }}>
    <div className="board" ref={board}>{items.freeItems}{notes.freeItems}</div>{notes.overlay}{items.overlay}
    {undo.toast && <UndoToast {...undo.toast} />}
  </div>
    <div className="composer" style={{ position: 'absolute', right: 10, top: 20 }}
      onDrop={e => { e.preventDefault(); e.currentTarget.dataset.files = Array.from(e.dataTransfer.files, f => f.name).join(','); }}>
      <textarea aria-label="Message" />
    </div></>;
}

createRoot(document.getElementById('root')!).render(<Board />);
