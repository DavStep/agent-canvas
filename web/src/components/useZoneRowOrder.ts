import { useRef, useState, type DragEvent } from 'react';
import type { OptionInteractions } from './Dropdown.tsx';

const mime = 'application/x-agent-canvas-zone-row';
const instructions = 'Drag to reorder, or press Option and the up or down arrow.';
const selector = 'button[role="option"][draggable="true"]:not([hidden])';

function visibleRows(row: HTMLButtonElement) {
  return [...row.closest('[role="listbox"]')!.querySelectorAll<HTMLButtonElement>(selector)];
}

export function useZoneRowOrder(save?: (ids: string[]) => void) {
  const source = useRef<HTMLButtonElement | null>(null);
  const mark = useRef<HTMLButtonElement | null>(null);
  const [announcement, announce] = useState('');

  function clearMark() {
    if (mark.current) delete mark.current.dataset.insert;
    mark.current = null;
  }
  function end() {
    clearMark();
    if (source.current) delete source.current.dataset.dragging;
    source.current = null;
  }

  function move(row: HTMLButtonElement, target: HTMLButtonElement, after: boolean) {
    const rows = visibleRows(target);
    if (row === target || !rows.includes(row) || !rows.includes(target)) return;
    const reordered = rows.filter(item => item !== row);
    const index = reordered.indexOf(target) + Number(after);
    if (index === rows.indexOf(row)) return;
    reordered.splice(index, 0, row);
    save?.(reordered.map(item => item.value));
    announce(`${row.dataset.search}, position ${index + 1} of ${rows.length}.`);
    requestAnimationFrame(() => {
      if (row.isConnected && row.closest(':popover-open')) row.focus({ preventScroll: true });
    });
  }

  function dropSide(e: DragEvent<HTMLButtonElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY >= r.top + r.height / 2;
  }

  const props: OptionInteractions = {
    draggable: true, title: instructions, 'aria-description': instructions, 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
    onDragStart(e) {
      end();
      source.current = e.currentTarget;
      e.currentTarget.dataset.dragging = '';
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(mime, e.currentTarget.value);
      e.stopPropagation();
    },
    onDragOver(e) {
      if (!source.current?.isConnected || !e.dataTransfer.types.includes(mime)) return;
      e.preventDefault(); e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (mark.current !== e.currentTarget) clearMark();
      if (source.current === e.currentTarget) return;
      mark.current = e.currentTarget;
      mark.current.dataset.insert = dropSide(e) ? 'after' : 'before';
    },
    onDragLeave(e) {
      if (mark.current === e.currentTarget && !(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) clearMark();
    },
    onDrop(e) {
      const row = source.current;
      if (!row?.isConnected || row.value !== e.dataTransfer.getData(mime)) return;
      e.preventDefault(); e.stopPropagation();
      move(row, e.currentTarget, dropSide(e));
      end();
    },
    onDragEnd: end,
    onKeyDown(e) {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault(); e.stopPropagation();
      const row = e.currentTarget;
      const rows = visibleRows(row);
      const down = e.key === 'ArrowDown';
      const target = rows[rows.indexOf(row) + (down ? 1 : -1)];
      if (target) {
        move(row, target, down);
        requestAnimationFrame(() => row.scrollIntoView({ block: 'nearest' }));
      }
    },
  };
  return { props, announcement };
}
