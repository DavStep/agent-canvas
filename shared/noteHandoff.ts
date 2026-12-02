import { isNoteId, noteTitle, type NoteItem } from './boardNotes.ts';
import { noteRows } from './noteBlocks.ts';
import type { ChatState, ChatItem } from './chat.ts';
import { isHandoffTool, toolName } from './delegation.ts';

const source = /^\[Canvas note (note:[a-f0-9]{8,40})\]$/m;
export const withoutNoteMarker = (message: string) => source.test(message) ? message.replace(source, '').trimStart() : message;
export const sourceNoteId = (message: string) => source.exec(message)?.[1];

export function withNote(instruction: string, note: NoteItem): string {
  let imageNumber = 0;
  const blocks = noteRows(note).flat().map(block => {
    if (block.text !== undefined) return block.text;
    const image = note.images?.find(img => img.id === block.id);
    return `[Note image ${++imageNumber}: ${image?.name ?? 'Picture'}]`;
  });
  return [`[Canvas note ${note.id}]`, instruction.trim(), noteTitle(note), ...blocks].filter(Boolean).join('\n\n');
}

/** The separate owner-IPC argument distinguishes an attached note from a pasted transcript. */
export function attachedNoteId(value: unknown, text: string, notes: readonly NoteItem[]): string | undefined {
  if (value === undefined) return;
  if (!isNoteId(value) || value !== sourceNoteId(text) || !notes.some(n => n.id === value))
    throw new Error('The attached note is unavailable.');
  return value;
}

/** Read the live source only in a project chat the owner has shared it with. */
export function readSharedSource(notes: readonly NoteItem[], recipient: string, id: string): string {
  const note = notes.find(n => n.id === id && n.sharedWith?.includes(recipient));
  if (!note) throw new Error('This source note is unavailable in this chat.');
  return withNote('', note);
}

/** A steer can arrive after this tool started. Associate it with the owner message before the call. */
export function dispatchedNote(item: ChatItem, state: ChatState): string | undefined {
  if (item.kind !== 'tool' || item.status !== 'done' || !isHandoffTool(item.name)) return;
  const index = state.items.findLastIndex(i => i.id === item.id);
  for (let i = index - 1; i >= 0; i--) {
    const message = state.items[i]!;
    if (message.kind === 'tool' && message.status === 'done' && ['read_attached_note', 'list_notes'].includes(toolName(message.name)) && isNoteId(message.target)) return message.target;
    if (message.kind === 'user' && !message.queued) return sourceNoteId(message.text);
  }
}
