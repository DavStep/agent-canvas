import { isNoteImage, isNoteText, MAX_NOTE_IMAGES, type NoteImage, type NoteItem } from './boardNotes.ts';

/** Image cells reference an existing attachment id. Text cells contain the original Markdown. */
export interface NoteBlock { id: string; text?: string }
export type NoteRows = NoteBlock[][];
export interface Placement { anchor: string; side: 'left' | 'right' | 'below' }
export type BlockEdit =
  | { kind: 'addText'; id: string; at: Placement }
  | { kind: 'discardEmpty'; id: string }
  | { kind: 'write'; id: string; text: string }
  | { kind: 'move'; id: string; at: Placement }
  | { kind: 'attach'; images: NoteImage[]; at?: Placement }
  | { kind: 'removeImage'; id: string };

export const BODY = 'body';
export const MAX_TEXT_BLOCKS = 100;
const textId = (id: unknown): id is string => typeof id === 'string' && (id === BODY || /^nt:[a-f0-9]{12}$/.test(id));
const imageId = (id: unknown): id is string => typeof id === 'string' && /^ni:[a-f0-9]{8,32}$/.test(id);
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const placement = (v: unknown): v is Placement => record(v) && (textId(v.anchor) || imageId(v.anchor))
  && (v.side === 'left' || v.side === 'right' || v.side === 'below');

export function isBlockEdit(v: unknown): v is BlockEdit {
  if (!record(v)) return false;
  switch (v.kind) {
    case 'addText': return textId(v.id) && v.id !== BODY && placement(v.at);
    case 'discardEmpty': return textId(v.id) && v.id !== BODY;
    case 'write': return textId(v.id) && isNoteText(v.text);
    case 'move': return imageId(v.id) && placement(v.at);
    case 'attach': return Array.isArray(v.images) && v.images.length > 0 && v.images.length <= MAX_NOTE_IMAGES
      && v.images.every(isNoteImage) && (v.at === undefined || placement(v.at));
    case 'removeImage': return imageId(v.id);
    default: return false;
  }
}

/** Legacy notes keep their original fields on disk until a layout edit needs rows. */
export const noteRows = (note: NoteItem): NoteRows => note.rows ?? [
  [{ id: BODY, text: note.text }], ...(note.images ?? []).map(({ id }) => [{ id }]),
];
export const blockText = (rows: NoteRows): string => rows.flat().map(b => b.text).filter(Boolean).join('\n\n');

export function rowsMatchNote(rows: unknown, note: Pick<NoteItem, 'text' | 'images'>): rows is NoteRows {
  if (!Array.isArray(rows) || rows.length > MAX_TEXT_BLOCKS + MAX_NOTE_IMAGES) return false;
  const ids = new Set<string>();
  const pictures = new Set(note.images?.map(img => img.id));
  let texts = 0;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 1 || row.length > 2) return false;
    for (const b of row) {
      if (!record(b) || typeof b.id !== 'string' || ids.has(b.id)) return false;
      ids.add(b.id);
      if (textId(b.id) && isNoteText(b.text)) texts++;
      else if (b.text !== undefined || !pictures.delete(b.id)) return false;
    }
  }
  return texts > 0 && texts <= MAX_TEXT_BLOCKS && pictures.size === 0 && blockText(rows) === note.text;
}

const without = (rows: NoteRows, id: string) => rows.map(row => row.filter(b => b.id !== id)).filter(row => row.length);

/** Keep the two named neighbours together. A displaced neighbour keeps its reading order. */
function place(rows: NoteRows, block: NoteBlock, at?: Placement): NoteRows {
  const next = [...rows];
  const index = at ? rows.findIndex(row => row.some(b => b.id === at.anchor)) : -1;
  if (!at || index < 0) next.push([block]);
  else if (at.side === 'below') next.splice(index + 1, 0, [block]);
  else {
    const row = rows[index]!;
    const slot = row.findIndex(b => b.id === at.anchor);
    const anchor = row[slot]!;
    const pair = at.side === 'left' ? [block, anchor] : [anchor, block];
    next.splice(index, 1, ...[row.slice(0, slot), pair, row.slice(slot + 1)].filter(r => r.length));
  }
  return next;
}

export function editBlocks(note: NoteItem, edit: BlockEdit): NoteItem {
  let rows = noteRows(note);
  let images = note.images ?? [];
  switch (edit.kind) {
    case 'write': {
      if (!note.rows && edit.id === BODY) return { ...note, text: edit.text };
      if (!rows.some(row => row.some(b => b.id === edit.id))) return note;
      rows = rows.map(row => row.map(b => b.id === edit.id ? { ...b, text: edit.text } : b));
      break;
    }
    case 'discardEmpty': {
      const texts = rows.flat().filter(b => b.text !== undefined);
      if (texts.length < 2 || !texts.some(b => b.id === edit.id && b.text === '')) return note;
      rows = without(rows, edit.id);
      break;
    }
    case 'addText':
      if (rows.flat().some(b => b.id === edit.id) || rows.flat().filter(b => b.text !== undefined).length >= MAX_TEXT_BLOCKS) return note;
      rows = place(rows, { id: edit.id, text: '' }, edit.at);
      break;
    case 'move':
      if (edit.id === edit.at.anchor || !images.some(img => img.id === edit.id)) return note;
      rows = place(without(rows, edit.id), { id: edit.id }, edit.at);
      break;
    case 'attach': {
      let at = edit.at;
      for (const img of edit.images) {
        if (images.length >= MAX_NOTE_IMAGES || images.some(i => i.id === img.id)) continue;
        images = [...images, img];
        rows = place(rows, { id: img.id }, at);
        at = { anchor: img.id, side: 'below' };
      }
      if (!note.rows && !edit.at) return { ...note, images };
      break;
    }
    case 'removeImage':
      if (!images.some(img => img.id === edit.id)) return note;
      images = images.filter(img => img.id !== edit.id);
      rows = without(rows, edit.id);
      if (!note.rows) return { ...note, images: images.length ? images : undefined };
      break;
  }
  const text = blockText(rows);
  if (!isNoteText(text)) return note;
  const ordered = rows.flat().filter(b => b.text === undefined).map(b => images.find(img => img.id === b.id)!);
  return { ...note, rows, text, images: ordered.length ? ordered : undefined };
}

/** Whole-body tool writes replace the text at the first text slot. Picture edits retain surviving slots. */
export function reconcileNoteRows(before: NoteItem, after: NoteItem): NoteItem {
  if (!before.rows) return after;
  const kept = new Set(after.images?.map(img => img.id));
  let replaced = false;
  let rows = before.rows.map(row => row.flatMap((b): NoteBlock[] => {
    if (b.text === undefined) return kept.delete(b.id) ? [b] : [];
    if (before.text === after.text) return [b];
    if (replaced) return [];
    replaced = true;
    return [{ ...b, text: after.text }];
  })).filter(row => row.length);
  rows = [...rows, ...Array.from(kept, id => [{ id }])];
  return { ...after, rows };
}
