import { useEffect, useRef, useState, type DragEvent as ReactDragEvent, type RefObject } from 'react';
import { incomingFrom, mayBringImage, EXPLORER_TYPE } from '../board/imports.ts';
import { imageMimeOf } from '../../../shared/boardItems.ts';
import { MAX_NOTE_IMAGES, type NoteItem } from '../../../shared/boardNotes.ts';
import type { Placement } from '../../../shared/noteBlocks.ts';

export const imageFiles = (list?: FileList | null) => Array.from(list ?? []).filter(f => f.type.startsWith('image/') || imageMimeOf(f.name));
const MIME = 'application/x-canvas-note-picture';

/** The whole block is a target, including the empty space beside a small thumbnail. */
function placement(node: HTMLElement, event: DragEvent, moving: string | null): Placement | null {
  let cell = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-note-block]') : null;
  if (!cell) {
    // Between rows or in the sheet's blank space, use the nearest block on screen.
    let nearest = Infinity;
    for (const block of node.querySelectorAll<HTMLElement>('[data-note-block]')) {
      if (block.dataset.noteBlock === moving) continue;
      const box = block.getBoundingClientRect();
      const dx = Math.max(0, box.left - event.clientX, event.clientX - box.right);
      const dy = Math.max(0, box.top - event.clientY, event.clientY - box.bottom);
      const distance = dx * dx + dy * dy;
      if (distance < nearest) { nearest = distance; cell = block; }
    }
  }
  if (!cell || cell.dataset.noteBlock === moving) return null;
  const anchor = cell.dataset.noteBlock!;
  const box = cell.getBoundingClientRect();
  const below = event.clientY >= box.top + box.height * 0.72;
  if (below) return { anchor, side: 'below' };
  return { anchor, side: event.clientX < box.left + box.width / 2 ? 'left' : 'right' };
}

export function useNoteDrops(el: RefObject<HTMLElement | null>, note: NoteItem,
  add: (files: (File | URL)[], at?: Placement) => void, move: (id: string, at: Placement) => void) {
  const latest = useRef({ note, add, move });
  latest.current = { note, add, move };
  const moving = useRef<string | null>(null);
  const [hint, setHint] = useState<Placement | null>(null);
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const handle = (e: DragEvent) => {
      const dt = e.dataTransfer;
      if (!dt) return;
      const internal = dt.types.includes(MIME);
      if (!internal && (dt.types.includes(EXPLORER_TYPE) || !mayBringImage(dt))) return;
      e.stopPropagation();
      e.preventDefault();
      const { note, add, move } = latest.current;
      const valid = internal ? !!moving.current : (note.images?.length ?? 0) < MAX_NOTE_IMAGES;
      const at = valid ? placement(node, e, moving.current) : null;
      if (e.type === 'drop') {
        setHint(null);
        if (at && internal && moving.current && dt.getData(MIME) === moving.current) move(moving.current, at);
        moving.current = null;
        if (at && !internal) {
          const files = incomingFrom(dt).flatMap((item): (File | URL)[] => {
            if (item.kind === 'file') return [item.file];
            if (item.kind === 'url') {
              try { return [new URL(item.url)]; } catch { return []; }
            }
            return [];
          });
          if (files.length) add(files, at);
        }
        return;
      }
      dt.dropEffect = at ? internal ? 'move' : 'copy' : 'none';
      setHint(old => old?.anchor === at?.anchor && old?.side === at?.side ? old : at);
    };
    const leave = (e: DragEvent) => {
      if (!(e.relatedTarget instanceof Node && node.contains(e.relatedTarget))) setHint(null);
    };
    const paste = (e: ClipboardEvent) => {
      const files = imageFiles(e.clipboardData?.files);
      if (!files.length) return;
      e.preventDefault();
      e.stopPropagation();
      latest.current.add(files);
    };
    // Native listeners run before the workspace's native image-import handler.
    node.addEventListener('dragover', handle);
    node.addEventListener('drop', handle);
    node.addEventListener('dragleave', leave);
    node.addEventListener('paste', paste);
    return () => {
      node.removeEventListener('dragover', handle);
      node.removeEventListener('drop', handle);
      node.removeEventListener('dragleave', leave);
      node.removeEventListener('paste', paste);
    };
  }, [el]);
  return {
    hint,
    start(e: ReactDragEvent, id: string) {
      e.stopPropagation();
      moving.current = id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(MIME, id);
    },
    end() { moving.current = null; setHint(null); },
  };
}
