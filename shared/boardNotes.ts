// Notes on the board: a card the owner writes in, with pictures attached. A note is kept in the
// saved layout beside the zones, so the page, the reader and the canvas agent change one with
// layout ops exactly as they change a zone, and a reload or a restart finds it where it was.
// A note floats free on the board at a point, or sits in a zone's grid at a column and a top,
// which is how board images are placed too (shared/boardItems.ts): a note reuses that place and
// its check, so the zone's cards flow around both the same way (web/src/board/flowItems.ts).
// A note's pictures are always copies in the app's data folder, never files on disk the board
// watches: a note keeps what was put in it even when the original is moved or deleted.
// Pure, and safe for the sandboxed preload: no `node:` imports.
import { isImageSource, isItemPlace, resizeAnchorOf, type ZonePlace, type ImageSource, type ItemPlace } from './boardItems.ts';
import { editBlocks, isBlockEdit, reconcileNoteRows, rowsMatchNote, type BlockEdit, type NoteRows } from './noteBlocks.ts';
import { blockSchema, widgetSchema, type WidgetContent } from './widgets/schema.ts';
import { ZONE_CONTENT_TOP } from './zoneSize.ts';
import { COLUMN_STEP } from './cardSlots.ts';
import type { Layout } from './types.ts';

/** A note's colour is an index into the chart tokens, as a zone's is; 6 is the quiet grey. */
export const NOTE_HUES = 7;
/** A new note's colour: the quiet grey, a plain sheet. */
export const NOTE_PLAIN = 6;
export const MAX_NOTES = 200;
export const MAX_NOTE_TITLE = 160;
export const MAX_NOTE_TEXT = 20_000;
export const MAX_NOTE_IMAGES = 12;
export const NOTE_IMAGE_MIN_WIDTH = 48;
/** A note opens about a card wide, with room for a few lines. */
export const NOTE_WIDTH = 248;
export const NOTE_HEIGHT = 152;
/** A note can be dragged no smaller than a title and no larger than the board's other things. */
export const NOTE_MIN_W = 128;
export const NOTE_MIN_H = 64;
export const NOTE_MAX = 2400;
const MAX_NAME = 255;
const NOTE_ID = /^note:[a-f0-9]{8,40}$/;
const NOTE_IMAGE_ID = /^ni:[a-f0-9]{8,32}$/;

/** One picture in a note: a copy in the data folder, under the name it arrived with. */
export interface NoteImage {
  id: string;
  src: ImageSource;
  name: string;
  /** Preferred thumbnail width in canvas pixels. Omitted for automatic sizing. */
  displayWidth?: number;
  /** Its own size in pixels, once known, so its thumbnail keeps its shape. */
  natural?: { width: number; height: number };
}

export interface NoteDispatch { recipient: string; name: string; at: number }

export interface NoteItem {
  kind?: 'process-report';
  /** Declarative kit content alongside the editable body. Null explicitly clears a report widget. */
  widget?: WidgetContent | null;
  id: string;
  place: ItemPlace;
  /** Its frame on the board, canvas px. */
  width: number;
  height: number;
  /** Keep the owner’s chosen size when the contents need scrolling. */
  fixedSize?: boolean;
  title: string;
  /** Paragraphs with a little Markdown (web/src/notes/NoteBody.tsx). */
  text: string;
  hueIndex: number;
  images?: NoteImage[];
  rows?: NoteRows;
  /** When it was last written to (epoch ms), for the agent's list and for ordering. */
  editedAt?: number;
  dispatched?: NoteDispatch;
  /** Coordinator chats to which the owner has sent this source. */
  sharedWith?: string[];
}

export interface NotePatch {
  widget?: WidgetContent | null;
  title?: string;
  text?: string;
  hueIndex?: number;
  images?: NoteImage[];
  editedAt?: number;
  dispatched?: NoteDispatch;
  shareWith?: string;
}

export type NoteOp =
  | { type: 'addNote'; note: NoteItem }
  | { type: 'moveNote'; id: string; place: ItemPlace }
  | { type: 'resizeNote'; id: string; width: number; height: number; fixedSize?: boolean; anchor?: ZonePlace }
  | { type: 'resizeNoteImage'; id: string; imageId: string; width: number; editedAt: number }
  | { type: 'editNoteBlocks'; id: string; edit: BlockEdit; editedAt: number }
  | { type: 'editNote'; id: string; patch: NotePatch }
  | { type: 'removeNote'; id: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isHue = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < NOTE_HUES;
const isNatural = (v: unknown): v is { width: number; height: number } =>
  isRecord(v) && isNum(v.width) && isNum(v.height) && v.width > 0 && v.height > 0 && v.width <= 100_000 && v.height <= 100_000;

export const isNoteId = (v: unknown): v is string => typeof v === 'string' && NOTE_ID.test(v);
export const isNoteText = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_NOTE_TEXT && !v.includes('\0');
export const isNoteTitle = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_NOTE_TITLE && !/[\r\n\0]/.test(v);
const isW = (v: unknown): v is number => isNum(v) && v >= NOTE_MIN_W && v <= NOTE_MAX;
const isH = (v: unknown): v is number => isNum(v) && v >= NOTE_MIN_H && v <= NOTE_MAX;

const isImageWidth = (v: unknown): v is number => isNum(v) && Number.isInteger(v) && v >= NOTE_IMAGE_MIN_WIDTH && v <= NOTE_MAX;

export function isNoteImage(v: unknown): v is NoteImage {
  return isRecord(v) && typeof v.id === 'string' && NOTE_IMAGE_ID.test(v.id) && isImageSource(v.src)
    && typeof v.name === 'string' && v.name.length <= MAX_NAME
    && (v.displayWidth === undefined || isImageWidth(v.displayWidth))
    && (v.natural === undefined || isNatural(v.natural));
}

/** The pictures of a saved or sent note, each id once: a damaged one is dropped, not the note. */
export function cleanNoteImages(v: unknown): NoteImage[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: NoteImage[] = [];
  for (const img of v) {
    if (!isNoteImage(img) || seen.has(img.id)) continue;
    seen.add(img.id);
    out.push({
      id: img.id, src: img.src, name: img.name,
      ...(img.natural && { natural: { width: img.natural.width, height: img.natural.height } }),
      ...(img.displayWidth !== undefined && { displayWidth: img.displayWidth }),
    });
    if (out.length >= MAX_NOTE_IMAGES) break;
  }
  return out;
}

const isRecipient = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 512;
const isDispatch = (v: unknown): v is NoteDispatch => isRecord(v) && typeof v.recipient === 'string'
  && v.recipient.length > 0 && v.recipient.length <= 512 && isNoteTitle(v.name) && isNum(v.at) && v.at > 0 && v.at <= 8.64e15;

export function isNoteItem(v: unknown): v is NoteItem {
  return isRecord(v) && isNoteId(v.id) && isItemPlace(v.place) && isW(v.width) && isH(v.height)
    && (v.widget == null || widgetSchema.safeParse(v.widget).success)
    && (v.kind === undefined || v.kind === 'process-report')
    && (v.fixedSize === undefined || typeof v.fixedSize === 'boolean')
    && isNoteTitle(v.title) && isNoteText(v.text) && isHue(v.hueIndex)
    && (v.images === undefined || (Array.isArray(v.images) && v.images.length <= MAX_NOTE_IMAGES && v.images.every(isNoteImage)))
    && (v.rows === undefined || rowsMatchNote(v.rows, { text: v.text, images: v.images as NoteImage[] | undefined }))
    && (v.sharedWith === undefined || (Array.isArray(v.sharedWith) && v.sharedWith.every(isRecipient)))
    && (v.dispatched === undefined || isDispatch(v.dispatched))
    && (v.editedAt === undefined || isNum(v.editedAt));
}

/** Older notes stored the heading in the body. Only promote a heading or a short label. */
function migrateNote(value: unknown): unknown {
  if (!isRecord(value) || value.title !== undefined || !isNoteText(value.text)) return value;
  const match = /^(?:[ \t]*\r?\n)*([^\r\n]+)(?:\r?\n|$)/.exec(value.text);
  const line = match?.[1]?.trim() ?? '';
  const heading = /^#{1,6}[ \t]+(.+)$/.exec(line);
  const shortLabel = line.length <= 64 && line.split(/\s+/).length <= 8
    && !/^(?:\s|[-*+>`~#|]|\d+[.)]\s|https?:\/\/|!?\[)/.test(match?.[1] ?? '') && !/[.!?]$/.test(line);
  const title = (heading?.[1] ?? (shortLabel ? line : '')).trim();
  if (!match || !title || !isNoteTitle(title)) return { ...value, title: '' };
  return { ...value, title, text: value.text.slice(match[0].length) };
}

/** The valid notes of a saved or sent list, each id once: a damaged note is dropped, never the layout. */
export function cleanNotes(v: unknown): NoteItem[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: NoteItem[] = [];
  for (const saved of v) {
    let note = migrateNote(saved);
    // Recover individual unsupported blocks on load. New writes use the strict catalogue.
    if (isRecord(note) && note.widget != null) {
      const w = note.widget;
      const blocks = isRecord(w) && Array.isArray(w.blocks) ? w.blocks.slice(0, 6) : [];
      const recover = (b: unknown) => {
        const parsed = blockSchema.safeParse(b);
        if (parsed.success) return parsed.data;
        const label = isRecord(b) && typeof b.title === 'string' ? b.title.slice(0, 120) : '';
        return { type: 'text', markdown: label ? label + ' (unsupported block).' : 'This version cannot display this block.' };
      };
      note = { ...note, widget: {
        ...(isRecord(w) && typeof w.title === 'string' && w.title.trim() && { title: w.title.trim().slice(0, 120) }),
        blocks: blocks.length ? blocks.map(recover) : [recover(null)],
      } };
    }
    // A damaged receipt or sharing list must never hide the owner's text and pictures.
    if (isRecord(note) && note.dispatched !== undefined && !isDispatch(note.dispatched)) {
      const { dispatched: _invalid, ...rest } = note;
      note = rest;
    }
    if (isRecord(note) && note.sharedWith !== undefined && (!Array.isArray(note.sharedWith) || !note.sharedWith.every(isRecipient))) {
      const { sharedWith: _invalid, ...rest } = note;
      note = rest;
    }
    // Recover from bad or newer placement data using the complete legacy projection.
    if (isRecord(note) && note.rows !== undefined && !isNoteItem(note)) {
      const { rows: _rows, ...fallback } = note;
      note = fallback;
    }
    if (!isNoteItem(note) || seen.has(note.id)) continue;
    seen.add(note.id);
    out.push(note);
    if (out.length >= MAX_NOTES) break;
  }
  return out;
}

/** A layout as loaded from disk, with its notes cleaned (absent stays absent). */
export function withCleanNotes(layout: Layout): Layout {
  if (layout.notes === undefined) return layout;
  return { ...layout, notes: cleanNotes(layout.notes) };
}

const hex = (bytes: number): string => {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
};
/** A fresh note id. */
export const newNoteId = (): string => `note:${hex(8)}`;
/** A fresh picture id, which belongs to its note (two notes may name the same copy). */
export const newNoteImageId = (): string => `ni:${hex(6)}`;

const clampW = (n: number): number => Math.round(Math.min(NOTE_MAX, Math.max(NOTE_MIN_W, n)));
const clampH = (n: number): number => Math.round(Math.min(NOTE_MAX, Math.max(NOTE_MIN_H, n)));

/** A new note, ready to go on the board with an addNote op. */
export function newNote(place: ItemPlace, opts: {
  widget?: WidgetContent | null; id?: string; title?: string; text?: string; hueIndex?: number; width?: number; height?: number; images?: NoteImage[]; editedAt?: number;
} = {}): NoteItem {
  const images = cleanNoteImages(opts.images ?? []);
  return {
    id: opts.id && isNoteId(opts.id) ? opts.id : newNoteId(),
    place,
    width: clampW(opts.width ?? NOTE_WIDTH),
    height: clampH(opts.height ?? NOTE_HEIGHT),
    title: isNoteTitle(opts.title) ? opts.title.trim() : '',
    text: isNoteText(opts.text) ? opts.text! : '',
    hueIndex: isHue(opts.hueIndex) ? opts.hueIndex! : NOTE_PLAIN,
    ...(opts.widget !== undefined && { widget: opts.widget }),
    ...(images.length > 0 ? { images } : {}),
    ...(opts.editedAt !== undefined && isNum(opts.editedAt) ? { editedAt: opts.editedAt } : {}),
  };
}

/** A copy of a note at another place, with a new id; its pictures are the same copies on disk. */
export function duplicateNote(note: NoteItem, place: ItemPlace, at?: number): NoteItem {
  const copy: NoteItem = { ...note, id: newNoteId(), place };
  delete copy.dispatched;
  delete copy.sharedWith;
  if (note.images) copy.images = note.images.map((img) => ({ ...img }));
  if (at !== undefined) copy.editedAt = at;
  return copy;
}

/** A sent note op as the reader takes it, or null when it is malformed. */
export function parseNoteOp(v: Record<string, unknown>): NoteOp | null {
  switch (v.type) {
    case 'addNote': {
      const note = migrateNote(v.note);
      return isNoteItem(note) ? { type: 'addNote', note } : null;
    }
    case 'moveNote':
      return isNoteId(v.id) && isItemPlace(v.place) ? { type: 'moveNote', id: v.id, place: v.place } : null;
    case 'resizeNote':
      return isNoteId(v.id) && isNum(v.width) && isNum(v.height)
        ? { type: 'resizeNote', id: v.id, width: clampW(v.width), height: clampH(v.height), ...resizeAnchorOf(v), ...(v.fixedSize === true && { fixedSize: true }) } : null;
    case 'resizeNoteImage':
      return isNoteId(v.id) && typeof v.imageId === 'string' && NOTE_IMAGE_ID.test(v.imageId) && isImageWidth(v.width) && isNum(v.editedAt)
        ? { type: 'resizeNoteImage', id: v.id, imageId: v.imageId, width: v.width, editedAt: v.editedAt } : null;
    case 'editNoteBlocks':
      return isNoteId(v.id) && isBlockEdit(v.edit) && isNum(v.editedAt)
        ? { type: 'editNoteBlocks', id: v.id, edit: v.edit, editedAt: v.editedAt } : null;
    case 'editNote': {
      if (!isNoteId(v.id) || !isRecord(v.patch)) return null;
      const p = v.patch;
      const patch: NotePatch = {};
      if (p.widget !== undefined) {
        const parsed = widgetSchema.nullable().safeParse(p.widget);
        if (!parsed.success) return null;
        patch.widget = parsed.data;
      }
      if (p.title !== undefined) {
        if (!isNoteTitle(p.title)) return null;
        patch.title = p.title.trim();
      }
      if (p.text !== undefined) {
        if (!isNoteText(p.text)) return null;
        patch.text = p.text;
      }
      if (p.hueIndex !== undefined) {
        if (!isHue(p.hueIndex)) return null;
        patch.hueIndex = p.hueIndex;
      }
      if (p.images !== undefined) {
        if (!Array.isArray(p.images) || p.images.length > MAX_NOTE_IMAGES || !p.images.every(isNoteImage)) return null;
        patch.images = cleanNoteImages(p.images);
      }
      if (p.shareWith !== undefined) {
        if (!isRecipient(p.shareWith)) return null;
        patch.shareWith = p.shareWith;
      }
      if (p.dispatched !== undefined) {
        if (!isDispatch(p.dispatched)) return null;
        const { recipient, name, at } = p.dispatched;
        patch.dispatched = { recipient, name, at };
      }
      if (p.editedAt !== undefined) {
        if (!isNum(p.editedAt)) return null;
        patch.editedAt = p.editedAt;
      }
      return Object.keys(patch).length === 0 ? null : { type: 'editNote', id: v.id, patch };
    }
    case 'removeNote':
      return isNoteId(v.id) ? { type: 'removeNote', id: v.id } : null;
    default:
      return null;
  }
}

export const isNoteOpType = (t: unknown): t is NoteOp['type'] =>
  t === 'addNote' || t === 'moveNote' || t === 'resizeNote' || t === 'resizeNoteImage' || t === 'editNote' || t === 'editNoteBlocks' || t === 'removeNote';

function replaceNote(layout: Layout, id: string, update: (note: NoteItem) => NoteItem): Layout {
  const notes = layout.notes ?? [];
  const i = notes.findIndex((n) => n.id === id);
  if (i < 0) return layout;
  const next = update(notes[i]!);
  if (JSON.stringify(next) === JSON.stringify(notes[i])) return layout;
  return { ...layout, notes: notes.map((n, j) => (j === i ? next : n)) };
}

/** One note op on a layout; anything malformed or unknown leaves it as it is. */
export function applyNoteOp(layout: Layout, op: NoteOp): Layout {
  const notes = layout.notes ?? [];
  switch (op.type) {
    case 'addNote': {
      if (!isNoteItem(op.note) || notes.some((n) => n.id === op.note.id) || notes.length >= MAX_NOTES) return layout;
      // Render the schema's output, including when a direct layout op carries extra fields.
      const note = op.note.widget ? { ...op.note, widget: widgetSchema.parse(op.note.widget) } : op.note;
      return { ...layout, notes: [...notes, note] };
    }
    case 'moveNote':
      if (!isItemPlace(op.place)) return layout;
      return replaceNote(layout, op.id, (n) => ({
        ...n,
        place: op.place.zone === null
          ? { zone: null, x: Math.round(op.place.x), y: Math.round(op.place.y) }
          : { ...op.place, top: Math.round(op.place.top) },
      }));
    case 'resizeNote':
      if (!isNum(op.width) || !isNum(op.height)) return layout;
      return replaceNote(layout, op.id, (n) => ({ ...n, width: clampW(op.width), height: clampH(op.height), ...(op.anchor && op.anchor.zone === n.place.zone && { place: op.anchor }), ...(op.fixedSize === true && { fixedSize: true }) }));
    case 'resizeNoteImage':
      if (!isImageWidth(op.width) || !isNum(op.editedAt)) return layout;
      return replaceNote(layout, op.id, (n) => {
        if (!n.images?.some(img => img.id === op.imageId && img.displayWidth !== op.width)) return n;
        return { ...n, editedAt: op.editedAt, images: n.images.map(img => img.id === op.imageId ? { ...img, displayWidth: op.width } : img) };
      });
    case 'editNoteBlocks':
      if (!isBlockEdit(op.edit) || !isNum(op.editedAt)) return layout;
      return replaceNote(layout, op.id, n => {
        const next = editBlocks(n, op.edit);
        return next === n ? n : { ...next, editedAt: op.editedAt };
      });
    case 'editNote':
      return replaceNote(layout, op.id, (n) => {
        const next: NoteItem = { ...n };
        const { title, text, hueIndex, images, editedAt } = op.patch;
        if (op.patch.widget !== undefined) {
          const parsed = widgetSchema.nullable().safeParse(op.patch.widget);
          if (!parsed.success) return n;
          next.widget = parsed.data;
        }
        if (isNoteTitle(title)) next.title = title.trim();
        if (text !== undefined && isNoteText(text)) next.text = text;
        if (hueIndex !== undefined && isHue(hueIndex)) next.hueIndex = hueIndex;
        if (images !== undefined) {
          const kept = cleanNoteImages(images);
          if (kept.length === 0) delete next.images; else next.images = kept;
        }
        const recipient = op.patch.shareWith;
        if (isRecipient(recipient) && !n.sharedWith?.includes(recipient)) next.sharedWith = [...n.sharedWith ?? [], recipient];
        const receipt = op.patch.dispatched;
        if (isDispatch(receipt) && receipt.at >= (n.dispatched?.at ?? 0)) next.dispatched = receipt;
        if (editedAt !== undefined && isNum(editedAt)) next.editedAt = editedAt;
        return reconcileNoteRows(n, next);
      });
    case 'removeNote':
      if (!notes.some((n) => n.id === op.id)) return layout;
      return { ...layout, notes: notes.filter((n) => n.id !== op.id) };
    default:
      return layout;
  }
}

/** A deleted zone's notes stay on the board, free, at about where they were in the zone. */
export function releaseNotes(layout: Layout, zone: { id: string; x: number | null; y: number | null }): Layout {
  const notes = layout.notes;
  if (!notes?.some((n) => n.place.zone === zone.id)) return layout;
  const x0 = zone.x ?? 0;
  const y0 = zone.y ?? 0;
  return {
    ...layout,
    notes: notes.map((n) => (n.place.zone !== zone.id ? n
      : { ...n, place: { zone: null, x: Math.round(x0 + 16 + (n.place.left ?? n.place.col * COLUMN_STEP)), y: Math.round(y0 + ZONE_CONTENT_TOP + n.place.top) } })),
  };
}

/** The notes kept in a zone, and the notes free on the board. */
export const notesInZone = (layout: Layout, zoneId: string): NoteItem[] =>
  (layout.notes ?? []).filter((n) => n.place.zone === zoneId);
export const freeNotes = (layout: Layout): NoteItem[] => (layout.notes ?? []).filter((n) => n.place.zone === null);
export const noteById = (layout: Layout, id: string): NoteItem | undefined => (layout.notes ?? []).find((n) => n.id === id);

/** The name used in the board header, search and the drag ghost. */
export const noteTitle = (note: Pick<NoteItem, 'title'>): string => note.title || 'Untitled';

/** What search matches a note by: everything written in it, and its pictures' names. */
export function noteMatches(note: Pick<NoteItem, 'title' | 'text' | 'images'>, words: string[]): boolean {
  const text = `${note.title} ${note.text} ${(note.images ?? []).map((i) => i.name).join(' ')}`.toLowerCase();
  return words.length > 0 && words.every((w) => text.includes(w));
}

/** Where the board asks main for a note's picture: `thumb` in the note, the file for the viewer. */
export function noteImageUrl(noteId: string, imageId: string, size: 'thumb' | 'full'): string {
  return `canvas-media://note/${encodeURIComponent(noteId)}?img=${encodeURIComponent(imageId)}&size=${size}`;
}

/** A task line's parts: `- [ ] buy milk` is an unticked "buy milk". Null for any other line. */
export function taskLine(line: string): { checked: boolean; label: string; indent: string; bullet: string } | null {
  const m = /^(\s*)([-*+])\s+\[([ xX])\]\s*(.*)$/.exec(line);
  return m ? { indent: m[1]!, bullet: m[2]!, checked: m[3]! !== ' ', label: m[4]! } : null;
}

/** The text with its `n`th task line (counted over the whole note) ticked or cleared. */
export function toggleTask(text: string, n: number): string {
  let seen = -1;
  return text.split('\n').map((line) => {
    const task = taskLine(line);
    if (task === null || ++seen !== n) return line;
    return `${task.indent}${task.bullet} [${task.checked ? ' ' : 'x'}] ${task.label}`;
  }).join('\n');
}

/** A note's text as a message carries it (dragged into a chat): its words, with the task marks
    kept, since they read as a list there too. */
export const noteMessageText = (note: Pick<NoteItem, 'title' | 'text'>): string =>
  [note.title, note.text.trim()].filter(Boolean).join('\n\n');
