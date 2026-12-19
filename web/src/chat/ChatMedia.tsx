import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ChatMedia } from '../../../shared/chatMedia.ts';
import { ImageViewer } from './images.tsx';

/** Only a completed answer with resolved table references provides this renderer. */
export const TablePreview = createContext<((source: string, row: number, column?: number) => ReactNode) | undefined>(undefined);
export const HiddenMedia = createContext<ReadonlySet<string> | undefined>(undefined);
export const MediaLabel = createContext<'option' | 'table' | null>(null);
export const MediaSession = createContext('');
export const chatMediaUrl = (session: string, src: string) => `canvas-media://item/?${new URLSearchParams({ session, src })}`;

export function MediaPreview({ media }: { media: ChatMedia }) {
  const session = useContext(MediaSession);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { src, kind } = media;
  const labelIn = useContext(MediaLabel);
  const hidden = useContext(HiddenMedia)?.has(src);
  if (labelIn === 'option' || (hidden && labelIn === 'table')) return media.label || (src.startsWith('data:') ? kind : src.split('/').pop()) || kind;
  if (hidden) return null;
  const remote = /^https:\/\//i.test(src);
  const direct = remote || new RegExp(`^data:${kind}/[\\w.+-]+;base64,`, 'i').test(src);
  const url = direct ? src : chatMediaUrl(session, src);
  const label = media.label || (direct ? kind : src.split('/').pop()) || kind;
  if (failed === url) return <span className="media-missing">{label} · Preview unavailable</span>;
  if (kind === 'video') return <video data-chat-media="" className="chat-video" controls preload="metadata" src={url} aria-label={label} onError={() => setFailed(url)} />;
  return <>
    <button type="button" className="chat-image" aria-label={`View ${label}`} onClick={() => setOpen(true)}>
      <img data-chat-media="" loading="lazy" referrerPolicy="no-referrer" src={url} alt={label} onError={() => setFailed(url)} />
    </button>
    {open && createPortal(<ImageViewer images={[{ mime: 'image/*', dataUrl: url }]} index={0} onIndex={() => {}} onClose={() => setOpen(false)} />, document.body)}
  </>;
}
