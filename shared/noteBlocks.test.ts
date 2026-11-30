import { expect, it } from 'vitest';
import { cleanNotes, duplicateNote, MAX_NOTE_TEXT, newNote, parseNoteOp, type NoteImage } from './boardNotes.ts';
import { editBlocks, noteRows, rowsMatchNote, type BlockEdit } from './noteBlocks.ts';

const first: NoteImage = { id: 'ni:aaaaaaaa', src: { kind: 'copy', file: 'a'.repeat(32) + '.png' }, name: 'first.png', displayWidth: 88 };
const legacy = newNote({ zone: null, x: 0, y: 0 }, { title: 'Feedback Notes', text: '- item\r\n- [ ] task\n', images: [first] });
const at = { anchor: first.id, side: 'right' } as const;
const id = 'nt:000000000001';

it('projects a legacy note without writing rows and recovers the full fallback from a damaged row', () => {
  const [loaded] = cleanNotes(JSON.parse(JSON.stringify([legacy])));
  expect(loaded).toEqual(legacy);
  expect(noteRows(loaded!)).toEqual([[{ id: 'body', text: legacy.text }], [{ id: first.id }]]);
  const rich = editBlocks(editBlocks(legacy, { kind: 'addText', id, at }), { kind: 'write', id, text: 'caption' });
  expect(rich.text).toBe(legacy.text + '\n\ncaption');
  expect(duplicateNote(rich, rich.place).rows).toEqual(rich.rows);
  for (const bad of [[], 'future format', [[{ id: 'body', text: 'different' }]], [...rich.rows!, [{ id: first.id }]]]) {
    const recovered = cleanNotes([{ ...rich, rows: bad }])[0]!;
    expect(recovered.rows).toBeUndefined();
    expect(recovered.text).toBe(rich.text);
    expect(recovered.images).toEqual(legacy.images);
  }
});

it('replays imports by id, appends when an anchor disappeared and respects the total Markdown budget', () => {
  const img = { ...first, id: 'ni:bbbbbbbb' };
  const attach: BlockEdit = { kind: 'attach', images: [img], at };
  const rich = editBlocks(legacy, { kind: 'addText', at, id });
  const removed = editBlocks(rich, { kind: 'removeImage', id: first.id });
  const imported = editBlocks(removed, attach);
  expect(imported.rows).toEqual([[{ id: 'body', text: legacy.text }], [{ id, text: '' }], [{ id: img.id }]]);
  expect(editBlocks(imported, attach)).toEqual(imported);
  expect(editBlocks(imported, { kind: 'write', id, text: 'x'.repeat(MAX_NOTE_TEXT) })).toEqual(imported);
  expect(rowsMatchNote(imported.rows, imported)).toBe(true);
  expect(parseNoteOp({ type: 'editNoteBlocks', id: legacy.id, editedAt: 0,
    edit: { kind: 'move', id: img.id, at: { ...at, side: 'elsewhere' } } })).toBeNull();
});
