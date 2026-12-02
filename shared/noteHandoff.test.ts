import { expect, it } from 'vitest';
import { newNote, applyNoteOp, cleanNotes, duplicateNote, parseNoteOp } from './boardNotes.ts';
import { attachedNoteId, dispatchedNote, readSharedSource, sourceNoteId, withNote } from './noteHandoff.ts';
import type { ChatItem, ChatState } from './chat.ts';
import type { Layout } from './types.ts';

const note = newNote({ zone: null, x: 25, y: 50 }, { title: 'Review', text: 'Opening\n\nCaption',
  images: ['first', 'second'].map((name, i) => ({ id: 'ni:0000000' + i, name: name + '.png',
    src: { kind: 'copy', file: 'a'.repeat(32) + '.png' } })) });
note.rows = [[{ id: 'body', text: 'Opening' }], [{ id: 'ni:00000001' }, { id: 'nt:000000000001', text: 'Caption' }], [{ id: 'ni:00000000' }]];
const text = withNote('Compare both', note);
const user: ChatItem = { kind: 'user', id: 'u', at: 1, text, images: [] };
const tool: Extract<ChatItem, { kind: 'tool' }> = { kind: 'tool', id: 't', at: 2, tool: 'mcp', name: 'project/create_chat',
  target: 'Review', status: 'done', output: 'worker', diffs: [], exitCode: null };
const state = (...items: ChatItem[]) => ({ items }) as ChatState;

it('preserves the source, complete text, and row order after image rearrangement', () => {
  expect(sourceNoteId(text)).toBe(note.id);
  expect(text).toContain('Opening\n\n[Note image 1: second.png]\n\nCaption\n\n[Note image 2: first.png]');
  expect(sourceNoteId(withNote('[Canvas note note:00000099]', note))).toBe(note.id);
});

it('requires the explicit attached source to grant a project access', () => {
  expect(attachedNoteId(undefined, text, [note])).toBeUndefined();
  expect(attachedNoteId(note.id, text, [note])).toBe(note.id);
  expect(() => attachedNoteId(note.id, 'Plain owner message', [note])).toThrow('unavailable');
  expect(() => attachedNoteId(note.id, text, [])).toThrow('unavailable');
});

it('marks a successful dispatch from its initiating message or a subsequent explicit source read', () => {
  const steer = { ...user, id: 'u2', text: 'Another task' };
  expect(dispatchedNote(tool, state(user, tool, steer))).toBe(note.id);
  expect(dispatchedNote(tool, state(user, steer, tool))).toBeUndefined();
  const read = { ...tool, id: 'r', name: 'project/read_attached_note', target: note.id };
  expect(dispatchedNote(tool, state(user, steer, read, tool))).toBe(note.id);
  for (const status of ['denied', 'failed', 'waiting', 'running'] as const)
    expect(dispatchedNote({ ...tool, status }, state(user, tool))).toBeUndefined();
  expect(dispatchedNote({ ...tool, name: 'project/set_plan' }, state(user, tool))).toBeUndefined();
});

it('stores recipient access and dispatch time independently, survives reload and clears both on duplication', () => {
  const original: Layout = { version: 1, assignments: {}, zones: [], notes: [note] };
  const share = parseNoteOp({ type: 'editNote', id: note.id, patch: { shareWith: 'orch' } })!;
  const shared = applyNoteOp(applyNoteOp(original, share), share);
  expect(shared.notes![0]!.sharedWith).toEqual(['orch']);
  expect(shared.notes![0]!.dispatched).toBeUndefined();
  expect(readSharedSource(shared.notes!, 'orch', note.id)).toContain('Caption');
  expect(() => readSharedSource(shared.notes!, 'other', note.id)).toThrow('unavailable');
  expect(() => readSharedSource([], 'orch', note.id)).toThrow('unavailable');
  const dispatch = (at: number) => parseNoteOp({ type: 'editNote', id: note.id, patch: { dispatched: { recipient: 'orch', name: 'Sketchbook', at } } })!;
  const saved = applyNoteOp(applyNoteOp(shared, dispatch(20)), dispatch(12));
  const [restored] = cleanNotes(JSON.parse(JSON.stringify(saved.notes)));
  expect(restored).toEqual({ ...note, sharedWith: ['orch'], dispatched: { recipient: 'orch', name: 'Sketchbook', at: 20 } });
  const copy = duplicateNote(restored!, note.place, 24);
  expect(copy.dispatched).toBeUndefined();
  expect(copy.sharedWith).toBeUndefined();
  expect(cleanNotes([{ ...note, dispatched: {}, sharedWith: false }])).toEqual([note]);
});
