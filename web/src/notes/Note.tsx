import { Dropdown } from '../components/Dropdown.tsx';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { MAX_NOTE_IMAGES, MAX_NOTE_TEXT, MAX_NOTE_TITLE, NOTE_MIN_W, NOTE_MAX, NOTE_PLAIN, noteImageUrl, noteTitle, toggleTask, type NoteItem } from '../../../shared/boardNotes.ts';
import { BODY, MAX_TEXT_BLOCKS, blockText, noteRows, type BlockEdit, type NoteBlock, type Placement } from '../../../shared/noteBlocks.ts';
import { imageFiles, useNoteDrops } from './useNoteDrops.ts';
import { glideFrom } from '../canvas/dragItem.ts';
import { ImageViewer } from '../chat/images.tsx';
import { dropFrom } from '../board/itemLive.ts';
import { hueToken } from '../components/ZoneMark.tsx';
import { useClosing } from '../useClosing.ts';
import { NoteSendMenu } from './NoteHandoff.tsx';
import { NotePicture } from './NotePicture.tsx';
import { WidgetContentView } from '../widgets/Widget.tsx';
import { reportSummary } from './reportSummary.ts';
import { NoteBody } from './NoteBody.tsx';

/** How long typing rests before it is saved. */
const SAVE_MS = 400;
const CONTENT_PADDING = 14;
const PICTURE_GAP = 6;
const PAIR_MIN_WIDTH = 236;
const HUE_NAMES = ['Purple', 'Teal', 'Amber', 'Rose', 'Blue', 'Green', 'Plain'];

export interface NoteProps {
  note: NoteItem;
  /** ` is-hit` (and ` is-hit-active`) while a search finds it. */
  searchClass?: string;
  /** Just made: it opens for writing, with the caret in it. */
  fresh?: boolean;
  onFreshDone?(): void;
  onInteract(): void;
  onOpenUsage(): void;
  onMoveStart(e: PointerEvent<HTMLElement>, el: HTMLElement): void;
  onResizeStart(e: PointerEvent<HTMLElement>, el: HTMLElement): void;
  onWidth(width: number, el: HTMLElement): void;
  onRemove(): void;
  onDuplicate(): void;
  onTitle(title: string): void;
  onBlockEdit(edit: BlockEdit): void;
  onHue(hueIndex: number): void;
  /** Measured content height in canvas pixels. Reports also shrink to fit. */
  onGrow(height: number): void;
  onAddFiles(files: (File | URL)[], at?: Placement): void;
  onResizeImage(id: string, width: number): void;
}

export const noteHue = (hueIndex: number): string => `var(${hueToken(hueIndex)})`;

export function Note({ note, searchClass = '', fresh = false, onFreshDone, onInteract, onOpenUsage, onMoveStart, onResizeStart, onWidth, onRemove, onDuplicate, onTitle, onBlockEdit, onHue, onGrow, onAddFiles, onResizeImage }: NoteProps) {
  const el = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [renaming, setRenaming] = useState(false);
  const titleButton = useRef<HTMLButtonElement>(null);
  const report = note.kind === 'process-report';
  const [details, setDetails] = useState(false);
  const summary = useMemo(() => report ? reportSummary(note.text) : null, [report, note.text]);
  const widget = note.widget === undefined ? summary?.widget : note.widget;
  const widgetView = widget && <WidgetContentView content={widget} place="note" />;
  const rows = useMemo(() => noteRows(note), [note]);
  const blocks = rows.flat();
  const [editing, setEditing] = useState<string | null>(fresh ? BODY : null);
  const [draft, setDraft] = useState(note.text);
  const [viewing, setViewing] = useState<number | null>(null);
  const { closing, close } = useClosing(onRemove);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<{ id: string; text: string } | null>(null);
  const latest = useRef({ onBlockEdit, onGrow });
  latest.current = { onBlockEdit, onGrow };

  // What is typed is saved when typing rests, and at once when the note stops being written in.
  const flush = useCallback(() => {
    if (saveTimer.current !== null) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    if (pending.current !== null) { latest.current.onBlockEdit({ kind: 'write', ...pending.current }); pending.current = null; }
  }, []);
  useEffect(() => {
    if (!editing) return;
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, [editing, flush]);
  const type = (text: string) => {
    setDraft(text);
    if (!editing) return;
    pending.current = { id: editing, text };
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, SAVE_MS);
  };
  const begin = (id: string, text: string) => {
    flush();
    setDraft(text);
    setEditing(id);
  };
  useEffect(() => {
    if (fresh) onFreshDone?.();
  }, [fresh, onFreshDone]);
  useLayoutEffect(() => {
    if (!editing) return;
    const f = field.current;
    if (!f) return;
    f.focus({ preventScroll: true });
    f.setSelectionRange(f.value.length, f.value.length);
  }, [editing]);
  const finish = () => {
    flush();
    if (editing && editing !== BODY && draft === '') onBlockEdit({ kind: 'discardEmpty', id: editing });
    setEditing(null);
  };

  // It grows to hold what it has; dragging its corner is how it gets smaller.
  const grownTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => {
    const node = el.current;
    const f = field.current;
    if (f) { f.style.height = '0px'; f.style.height = `${f.scrollHeight}px`; }
    if (!node || report) return;
    if (note.fixedSize) {
      if (grownTimer.current !== null) clearTimeout(grownTimer.current);
      grownTimer.current = null;
      return;
    }
    const grow = () => {
      const want = Math.min(NOTE_MAX, node.scrollHeight);
      if (want > node.clientHeight + 1) {
        node.style.height = `${want}px`;
        if (grownTimer.current !== null) clearTimeout(grownTimer.current);
        grownTimer.current = setTimeout(() => { grownTimer.current = null; latest.current.onGrow(want); }, SAVE_MS);
      }
    };
    grow();
    const content = node.querySelector('.wk-shell.is-note');
    if (!content) return;
    const observer = new ResizeObserver(grow);
    observer.observe(content);
    return () => observer.disconnect();
  }, [report, draft, editing, note.fixedSize, note.images, note.width, note.height, note.text, note.rows, note.widget, renaming]);
  useEffect(() => () => { if (grownTimer.current !== null) clearTimeout(grownTimer.current); }, []);
  // A saved size the note now has (resized, or grown and saved) is its size again.
  useLayoutEffect(() => { if (!report && el.current && grownTimer.current === null) el.current.style.height = `${note.height}px`; }, [note.height, report]);

  // The zone uses the same height as the visible report, including after font or width changes.
  useLayoutEffect(() => {
    const node = el.current;
    if (!report || !node) return;
    const measure = () => {
      if (node.offsetWidth === note.width && node.offsetHeight !== note.height && !node.classList.contains('is-resizing'))
        latest.current.onGrow(node.offsetHeight);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [report, note.width, note.height]);

  // Just dropped: it glides from where the hand left it (FLIP, as cards do), and does not arrive again.
  useLayoutEffect(() => {
    const node = el.current;
    const from = dropFrom.get(note.id);
    if (!node || !from) return;
    dropFrom.delete(note.id);
    node.dataset.moved = '';
    const board = node.closest('.board');
    const zoom = board ? new DOMMatrixReadOnly(getComputedStyle(board).transform).a : 1;
    glideFrom(node, from, zoom);
  });

  const drag = useNoteDrops(el, note, onAddFiles, (id, at) => onBlockEdit({ kind: 'move', id, at }));
  const images = note.images ?? [];
  const pictureSpace = note.width - CONTENT_PADDING * 2;
  const columns = images.length < 2 ? 1 : Math.max(1, Math.floor((pictureSpace + PICTURE_GAP) / (68 + PICTURE_GAP)));
  const title = noteTitle(note);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'd') { e.preventDefault(); onDuplicate(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (report && !details) { setDetails(true); return; }
      const first = blocks.find(b => b.text !== undefined)!;
      begin(first.id, first.text!);
    }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); close(); }
  };
  const stopPress = (e: PointerEvent) => e.stopPropagation();
  const full = images.map((img) => ({ mime: 'image/png', dataUrl: noteImageUrl(note.id, img.id, 'full') }));

  const visibleRows = rows.map(row => row.filter(b => b.id !== BODY || !!b.text || !images.length || editing === BODY)).filter(row => row.length);
  const canAddText = blocks.filter(b => b.text !== undefined).length < MAX_TEXT_BLOCKS;
  const addText = (anchor: string, side: Placement['side']) => {
    const id = `nt:${crypto.randomUUID().slice(-12)}`;
    onBlockEdit({ kind: 'addText', id, at: { anchor, side } });
    begin(id, '');
  };
  const drawBlock = (block: NoteBlock, paired: boolean, legacyGallery = false) => {
    const img = images.find(i => i.id === block.id);
    const side = drag.hint?.anchor === block.id ? drag.hint.side : undefined;
    const editingHere = editing === block.id;
    const otherText = editingHere ? blockText(rows.map(row => row.filter(b => b.id !== editing))) : '';
    const pairWidth = (pictureSpace - PICTURE_GAP) / 2;
    const slotWidth = paired && note.width >= PAIR_MIN_WIDTH ? pairWidth : pictureSpace;
    return <div key={block.id} className="bn-block" data-note-block={block.id} data-drop-side={side}
      role={legacyGallery ? 'listitem' : undefined}>
      {img ? <>
        <NotePicture image={img} noteId={note.id} availableWidth={slotWidth}
          columns={legacyGallery ? columns : 1} gap={PICTURE_GAP} single={!legacyGallery || images.length === 1}
          onDragStart={e => drag.start(e, img.id)} onDragEnd={drag.end}
          onOpen={() => setViewing(images.indexOf(img))} onRemove={() => onBlockEdit({ kind: 'removeImage', id: img.id })}
          onResize={width => onResizeImage(img.id, width)} />
        <Dropdown className="bn-add-text" label={`Add text near ${img.name}`} display="+ Text" value="" disabled={!canAddText}
          onChange={v => addText(img.id, v as Placement['side'])}
          options={[{ id: 'right', label: 'Text beside' }, { id: 'below', label: 'Text below' }]} />
      </> : editingHere ? (
        <textarea ref={field} className="bn-field" value={draft}
          maxLength={Math.max(0, MAX_NOTE_TEXT - otherText.length - (otherText ? 2 : 0))} aria-label="Note text"
          placeholder="Write a note…  # heading, **bold**, - list, - [ ] to do" spellCheck
          onChange={e => type(e.target.value)} onBlur={finish}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); e.currentTarget.blur(); el.current?.focus({ preventScroll: true }); }
          }} />
      ) : <div className="bn-readable" tabIndex={0} aria-label="Edit text block"
        onKeyDown={e => { if (e.target === e.currentTarget && e.key === 'Enter') { e.preventDefault(); begin(block.id, block.text ?? ''); } }}
        onClick={e => {
          if (!window.getSelection()?.toString() && !(e.target as Element).closest('a, button, input, label')) begin(block.id, block.text ?? '');
        }}>
        {block.text ? <NoteBody text={block.text} onToggle={n => onBlockEdit({ kind: 'write', id: block.id, text: toggleTask(block.text!, n) })} />
          : <p className="bn-empty">Write a note…</p>}
      </div>}
      {side && <div className="bn-drop-hint" aria-hidden="true">
        {side === 'below' ? 'Drop below' : `Drop ${side}`}
        {side !== 'below' && <span className="bn-narrow"> · stacks here</span>}
      </div>}
    </div>;
  };

  return (
    <article
      ref={el}
      className={`board-note${editing ? ' is-editing' : ''}${closing ? ' is-closing' : ''}${searchClass}`}
      data-item-id={note.id}
      data-note-id={note.id} data-fixed-size={(!report && note.fixedSize) || undefined} data-report={report || undefined}
      data-tinted={note.hueIndex !== NOTE_PLAIN || undefined}
      data-no-pan=""
      tabIndex={0}
      aria-roledescription={report ? 'report' : 'note'}
      aria-label={report ? title : `Note: ${title}`}
      style={{ width: note.width, height: report ? undefined : note.height, '--note-hue': noteHue(note.hueIndex) } as CSSProperties}
      onKeyDown={onKeyDown}
    >
      <header className="bn-header" onPointerDown={(e) => {
        if (e.button !== 0 || !el.current || (e.target as Element).closest('input, .bn-tools')) return;
        onMoveStart(e, el.current);
      }}>
        {renaming ? (
          <input className="bn-title-field" aria-label="Note title" placeholder="Untitled" maxLength={MAX_NOTE_TITLE}
            defaultValue={note.title} autoFocus onFocus={(e) => e.target.select()}
            onBlur={(e) => {
              const value = e.currentTarget.value.trim();
              if (value !== note.title) onTitle(value);
              setRenaming(false);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key !== 'Escape' && e.key !== 'Enter') return;
              e.preventDefault();
              if (e.key === 'Escape') e.currentTarget.value = note.title;
              e.currentTarget.blur();
              requestAnimationFrame(() => titleButton.current?.focus({ preventScroll: true }));
            }} />
        ) : (
          <button ref={titleButton} type="button" className="bn-title" aria-label={`Edit note title: ${title}`}
            title={title} onClick={() => setRenaming(true)}>{title}</button>
        )}
        {(!report || details) && <div className="bn-tools">
          <NoteSendMenu id={note.id} />
          <Dropdown className="bi-tool bn-hue-btn" label="Note colour" value={String(note.hueIndex)}
            display={<i className="bn-dot" aria-hidden="true" />} icon={false} onChange={v => onHue(Number(v))}
            options={HUE_NAMES.map((label, i) => ({ id: String(i), label,
              icon: <i className="dropdown-dot" aria-hidden="true" style={{ background: noteHue(i) }} /> }))} />
          <button type="button" className="bi-tool" aria-label="Attach a picture" title={images.length >= MAX_NOTE_IMAGES ? 'This note is full' : 'Attach a picture'}
            disabled={images.length >= MAX_NOTE_IMAGES} onPointerDown={stopPress} onClick={() => picker.current?.click()}>
            <svg className="i" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="m3 11.5 3.5-3.5 2.5 2.5 1.5-1.5 2.5 2.5" /><circle cx="10.5" cy="6" r="1" /></svg>
          </button>
          <button type="button" className="bi-tool" aria-label="Duplicate note" title="Duplicate (⌘D)" onPointerDown={stopPress} onClick={onDuplicate}>
            <svg className="i" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5" /><path d="M11 3.5V3a.5.5 0 0 0-.5-.5h-7A.5.5 0 0 0 3 3v7.5a.5.5 0 0 0 .5.5H4" /></svg>
          </button>
          <button type="button" className="bi-tool" aria-label="Delete note" title="Delete (Delete)" onPointerDown={stopPress} onClick={close}>
            <svg className="i" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" /></svg>
          </button>
        </div>}
      </header>
      {summary && <>
        {!details && <div className="bn-report-summary" onPointerDown={e => {
          const control = (e.target as Element).closest('button, a, input, [tabindex]');
          if (e.button === 0 && el.current && !(control && e.currentTarget.contains(control))) onMoveStart(e, el.current);
        }}>
          {widgetView}
          {summary.usage && <p className="bn-report-usage">{summary.usage}</p>}
          {summary.outcome && (!widget || summary.outcome !== summary.counts) && <p>{summary.outcome}</p>}
          {summary.next && <p>{summary.next}</p>}
        </div>}
        <div className="bn-report-actions">
          <button type="button" className="bn-report-details" aria-expanded={details}
            onClick={() => { onInteract(); setDetails(!details); }}>
            <span aria-hidden="true">{details ? '▾' : '▸'}</span> {details ? 'Hide details' : 'Full report'}
          </button>
          <button type="button" className="bn-report-details" onClick={onOpenUsage}>Current usage</button>
        </div>
      </>}
      {(!report || details) && <div className="bn-content" style={{ paddingInline: CONTENT_PADDING }} onPointerDown={e => { e.stopPropagation(); onInteract(); }}
        onClick={e => {
          if (e.target === e.currentTarget && !editing) {
            const last = blocks.findLast(b => b.text !== undefined)!;
            begin(last.id, last.text!);
          }
        }}>
        {widgetView}
        {note.rows ? <>
          {visibleRows.some(row => row.length === 2) && <p className="bn-stack-notice bn-narrow">Paired blocks stack at this width.</p>}
          {visibleRows.map(row => <div key={row[0]!.id} className="bn-row" data-paired={row.length === 2 || undefined}
            data-picture-first={row[0]!.text === undefined || undefined}>
            {row.map(b => drawBlock(b, row.length === 2))}
          </div>)}
        </> : <>
          {(note.text || !images.length || editing === BODY) && drawBlock(rows[0]![0]!, false)}
          {images.length > 0 && <div className="bn-pics" role="list" aria-label="Pictures">
            {rows.slice(1).map(row => drawBlock(row[0]!, false, true))}
          </div>}
        </>}
      </div>}
      {note.dispatched && <small className="bn-dispatched">Sent to {note.dispatched.name} · <time
        dateTime={new Date(note.dispatched.at).toISOString()} title={new Date(note.dispatched.at).toLocaleString()}>
        {new Date(note.dispatched.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time></small>}
      {report ? <span role="separator" aria-orientation="vertical" aria-label="Report width" tabIndex={0}
        aria-valuemin={NOTE_MIN_W} aria-valuemax={NOTE_MAX} aria-valuenow={note.width} className="bn-report-grip"
        title="Drag to change width, or use the left and right arrow keys"
        onKeyDown={e => {
          if (!el.current || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
          e.preventDefault(); e.stopPropagation();
          onWidth(note.width + (e.key === 'ArrowLeft' ? -16 : 16), el.current);
        }}
        onPointerDown={e => {
          if (e.button !== 0 || !el.current) return;
          e.stopPropagation(); e.preventDefault();
          onResizeStart(e, el.current);
        }}><svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" className="i">
          <path d="m5 5-3 3 3 3m6-6 3 3-3 3M2 8h12" /></svg></span>
        : <span className="bn-resize" aria-hidden="true" title="Drag to resize"
        onPointerDown={(e) => {
          if (e.button !== 0 || !el.current) return;
          e.stopPropagation();
          e.preventDefault();
          onResizeStart(e, el.current);
        }} />}
      <input ref={picker} type="file" accept="image/*" multiple hidden
        onChange={(e) => { const files = imageFiles(e.target.files); e.target.value = ''; if (files.length > 0) onAddFiles(files); }} />
      {viewing !== null && full[viewing] && (
        <ImageViewer images={full} index={viewing} onIndex={setViewing} onClose={() => setViewing(null)} />
      )}
    </article>
  );
}
