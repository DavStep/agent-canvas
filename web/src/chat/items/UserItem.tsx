// What the owner said: a right-aligned bubble, its words as safe Markdown (single line breaks kept), with any images above the text as small previews
// that open large when pressed, and any files attached by path as name chips (pressing one shows
// it in Finder). The files are read back from the provider's own block in the text.
import { memo } from 'react';
import { mediaKind } from '../../../../shared/chatMedia.ts';
import { MediaPreview } from '../ChatMedia.tsx';
import { splitFiles } from '../../../../shared/attachments.ts';
import type { ChatItem } from '../../../../shared/chat.ts';
import { revealFile } from '../../bridge.ts';
import { FileStrip, ImageStrip } from '../images.tsx';
import { Markdown } from '../Markdown.tsx';
import { sourceNoteId, withoutNoteMarker } from '../../../../shared/noteHandoff.ts';
import { NoteSourceLink } from '../../notes/NoteHandoff.tsx';
import { readBrief } from '../../../../shared/brief.ts';
import { BriefItem } from './BriefItem.tsx';

/** Drawn again only when its props change: unchanged items keep their identity (applyUpdate),
    so a streaming chat redraws only the item that grows. */
export const UserItem = memo(function UserItem({ item, replyText }: { replyText?: string; item: Extract<ChatItem, { kind: 'user' }> }) {
  const { text: marked, files } = splitFiles(replyText ?? item.text);
  // A brief an agent delegated shows compact (BriefItem); the owner's own words as Markdown.
  const { mark, body: text } = readBrief(marked);
  const noteId = sourceNoteId(text);
  if (mark) {
    return <BriefItem id={item.id} mark={mark} body={text} attached={(item.images.length > 0 || files.length > 0) && <>
      <ImageStrip images={item.images} label="Images sent" className="t-you-images" />
      <FileStrip files={files} label="Files sent" className="t-you-files" onOpen={(f) => { revealFile(f.path).catch(() => {}); }} />
    </>} />;
  }
  return (
    <div className="t-you" data-message-id={item.id}>
      <ImageStrip images={item.images} label="Images sent" className="t-you-images" />
      {files.filter(f => mediaKind(f.path) === 'video').map(f => <MediaPreview key={f.path} media={{ kind: 'video', src: f.path, label: f.name }} />)}
      <FileStrip files={files.filter(f => mediaKind(f.path) !== 'video')} label="Files sent" className="t-you-files" onOpen={(f) => { revealFile(f.path).catch(() => {}); }} />
      {text.trim() !== '' && <div className="t-you-text"><Markdown text={noteId ? withoutNoteMarker(text) : text} breaks /></div>}
      {noteId && <NoteSourceLink id={noteId} />}
      {item.queued && <small role="status">Queued in Codex</small>}
    </div>
  );
});
