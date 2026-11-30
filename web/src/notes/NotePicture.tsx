import { useState, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { NOTE_IMAGE_MIN_WIDTH, noteImageUrl, type NoteImage } from '../../../shared/boardNotes.ts';
import { trackDrag } from '../canvas/drag.ts';

interface Props {
  noteId: string;
  image: NoteImage;
  availableWidth: number;
  columns: number;
  gap: number;
  single: boolean;
  onDragStart(e: DragEvent): void;
  onDragEnd(): void;
  onOpen(): void;
  onRemove(): void;
  onResize(width: number): void;
}

export function NotePicture({ noteId, image, availableWidth, columns, gap, single, onDragStart, onDragEnd, onOpen, onRemove, onResize }: Props) {
  const [preview, setPreview] = useState<number | null>(null);
  const customWidth = preview ?? image.displayWidth;
  const width = Math.min(availableWidth, customWidth ?? (availableWidth - (columns - 1) * gap) / columns);
  const clamp = (value: number) => Math.round(Math.max(NOTE_IMAGE_MIN_WIDTH, Math.min(availableWidth, value)));

  function start(e: PointerEvent<HTMLSpanElement>) {
    if (e.button !== 0 || !e.isPrimary) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    const tile = e.currentTarget.parentElement!;
    const box = tile.getBoundingClientRect();
    const zoom = box.width / width;
    const dragged = (dx: number) => clamp(width + dx / zoom);
    trackDrag(e.nativeEvent, e.currentTarget, {
      frameMoves: true,
      onMove: dx => setPreview(dragged(dx)),
      onDrop: dx => {
        setPreview(null);
        const next = dragged(dx);
        if (next !== Math.round(width)) onResize(next);
      },
      onCancel: () => setPreview(null),
    });
  }

  function keyboard(e: KeyboardEvent<HTMLSpanElement>) {
    let next: number;
    switch (e.key) {
      case 'ArrowLeft': case 'ArrowDown': next = width - 8; break;
      case 'ArrowRight': case 'ArrowUp': next = width + 8; break;
      case 'Home': next = NOTE_IMAGE_MIN_WIDTH; break;
      case 'End': next = availableWidth; break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (clamp(next) !== Math.round(width)) onResize(clamp(next));
  }

  const showFull = single || customWidth !== undefined;
  const aspectRatio = image.natural ? `${image.natural.width} / ${image.natural.height}` : '4 / 3';
  return (
    <div className="bn-pic" data-resizing={preview !== null || undefined}
      style={{ width,
        aspectRatio: showFull ? aspectRatio : '1' }}>
      <button type="button" className="bn-pic-open" aria-label={`Open ${image.name}`} title={`${image.name} · Click to open, drag to place`} draggable
        onDragStart={onDragStart} onDragEnd={onDragEnd}
        onClick={onOpen}>
        <img src={noteImageUrl(noteId, image.id, 'thumb')} alt="" draggable={false} decoding="async" referrerPolicy="no-referrer"
          style={{ objectFit: showFull ? 'contain' : 'cover' }} />
      </button>
      <button type="button" className="bn-pic-remove bi-tool" aria-label={`Remove ${image.name} from the note`} title="Remove picture"
        onClick={onRemove}>
        <svg className="i" width="10" height="10" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" /></svg>
      </button>
      <span className="bn-pic-resize bi-tool" role="slider" tabIndex={0} aria-label={`Resize ${image.name}`}
        aria-valuemin={NOTE_IMAGE_MIN_WIDTH} aria-valuemax={availableWidth} aria-valuenow={Math.round(width)}
        aria-valuetext={`${Math.round(width)} pixels wide`} title="Drag to resize picture, or use the arrow keys"
        onPointerDown={start} onKeyDown={keyboard}>
        <svg className="i" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 12 8-8m-4 8 4-4" /></svg>
      </span>
    </div>
  );
}
