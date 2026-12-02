import { createContext, useContext, useState } from 'react';
import { noteImageUrl, noteTitle, type NoteItem } from '../../../shared/boardNotes.ts';
import { noteRows } from '../../../shared/noteBlocks.ts';
import { NoteBody } from './NoteBody.tsx';
import { notesBridge } from '../bridge.ts';
import type { ImageRef } from '../../../shared/chat.ts';

export interface NoteDestination { id: string; label: string }
export interface NoteHandoff {
  find(id: string): NoteItem | undefined;
  openSource(id: string): void;
  destinations: NoteDestination[];
  stage(id: string, destination: string): void;
}
export const NoteHandoffContext = createContext<NoteHandoff | null>(null);

export function NoteSourceLink({ id }: { id: string }) {
  const board = useContext(NoteHandoffContext);
  const note = board?.find(id);
  return <button type="button" className="note-source-link" disabled={!note}
    onClick={() => board?.openSource(id)}>{note ? 'Open source note' : 'Source note unavailable'}</button>;
}

export function AttachedNote({ note, onRemove }: { note?: NoteItem; onRemove(): void }) {
  const [expanded, setExpanded] = useState(false);
  return <div className="attached-note">
    <details onToggle={e => setExpanded(e.currentTarget.open)}><summary><span className="attached-kind">Note</span> {note ? noteTitle(note) : 'Source unavailable'}</summary>
      {note && expanded && <div className="attached-note-content bn-text">{noteRows(note).flat().map(b => b.text !== undefined
        ? <NoteBody text={b.text} key={b.id} />
        : <img key={b.id} loading="lazy" src={noteImageUrl(note.id, b.id, 'thumb')} alt={note.images?.find(i => i.id === b.id)?.name} />)}</div>}
    </details>
    {note && <NoteSourceLink id={note.id} />}
    <button type="button" className="attached-remove" aria-label="Remove attached note" onClick={onRemove}>×</button>
  </div>;
}

/** Resolve attachment bytes only for a submitted turn. The draft and its retry hold the source id. */
export async function noteImagesForSend(note: NoteItem): Promise<ImageRef[]> {
  const images: ImageRef[] = [];
  for (const block of noteRows(note).flat()) {
    if (block.text !== undefined) continue;
    const img = note.images?.find(i => i.id === block.id);
    if (!img) throw new Error('A picture is missing from the attached note.');
    const { mime, data } = await notesBridge.chatImage(note.id, img.id);
    const blob = new Blob([new Uint8Array(data)], { type: mime });
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error(`Could not read ${img.name}`));
      reader.readAsDataURL(blob);
    });
    images.push({ mime, dataUrl });
  }
  return images;
}

export function NoteSendMenu({ id }: { id: string }) {
  const board = useContext(NoteHandoffContext);
  if (!board) return null;
  return <label className="bn-send-menu bi-tool" title="Send to orchestrator…">
    <span aria-hidden="true">↗</span>
    <select aria-label="Send to orchestrator…" value="" onChange={e => board.stage(id, e.currentTarget.value)}>
      <option value="" disabled>Send to orchestrator…</option>
      <optgroup label="Send to orchestrator…">{board.destinations.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}</optgroup>
    </select>
  </label>;
}
