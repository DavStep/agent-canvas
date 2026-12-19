import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FileRef } from '../../../shared/attachments.ts';
import { chatFile } from '../bridge.ts';
import { chatMediaUrl, MediaSession } from './ChatMedia.tsx';
import { MediaViewer } from './images.tsx';

function transfer(from: HTMLVideoElement, to: HTMLVideoElement, restart = false) {
  from.pause();
  to.muted = from.muted;
  to.volume = from.volume;
  to.playbackRate = from.playbackRate;
  to.currentTime = restart && from.ended ? 0 : from.currentTime;
}

export function SentVideo({ file, item }: { file: FileRef; item: string }) {
  const session = useContext(MediaSession);
  const src = chatMediaUrl(session, file.path);
  const inline = useRef<HTMLVideoElement>(null);
  const large = useRef<HTMLVideoElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [incomplete, setIncomplete] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    void chatFile(session, item, file.path, 'info').then(result => {
      if (!live) return;
      if (result.status === 'available') setIncomplete(!!result.incomplete);
      if (result.status === 'missing') setError('Video unavailable.');
    }).catch(() => {});
    return () => { live = false; };
  }, [session, item, file.path]);

  const pauseOthers = (current: HTMLVideoElement) => {
    inline.current?.closest('.thread')?.querySelectorAll<HTMLVideoElement>('video[data-chat-media]').forEach(player => {
      if (player !== current && !player.paused) player.pause();
    });
  };

  const external = (action: 'open' | 'reveal', text: string) =>
    <button type="button" className="t-btn ghost" title={file.path}
      data-chat-file={JSON.stringify([session, item, file.path, action])}
      onClick={async () => {
        inline.current?.pause();
        large.current?.pause();
        const result = await chatFile(session, item, file.path, action).catch(() => null);
        setError(result?.status === 'opened' ? '' : result?.status === 'missing' ? 'Video unavailable.' : 'Couldn’t open the file.');
      }}>{text}</button>;

  const notice = error || (incomplete ? 'Incomplete file. Only the beginning may play.' : failed ? 'Can’t play this video here.' : '');
  const fallback = <>{external('open', 'Open original')}{(failed || error) && external('reveal', 'Show in Finder')}</>;
  return <div className="sent-video">
    {failed && <div className="sent-video-name">{file.name}</div>}
    {!failed && <video ref={inline} className="chat-video" data-chat-media="" controls playsInline preload="metadata"
      src={src} aria-label={file.name} onPlay={e => pauseOthers(e.currentTarget)} onError={() => setFailed(true)} />}
    {notice && <div role="status">{notice}</div>}
    <div className="sent-video-actions">
      {!failed && <button type="button" className="t-btn outline" onClick={() => {
        inline.current?.pause();
        setExpanded(true);
      }}>Play in viewer</button>}
      {fallback}
    </div>
    {expanded && createPortal(<MediaViewer kind="video" label={file.name} tools={<>
      {notice && <span role="status">{notice}</span>}{fallback}
    </>} onClose={() => {
      if (large.current && inline.current) transfer(large.current, inline.current);
      setExpanded(false);
    }}>
      {!failed && <video ref={large} data-chat-media="" controls playsInline src={src} aria-label={file.name} onPlay={e => pauseOthers(e.currentTarget)}
        onLoadedMetadata={e => {
          if (inline.current) transfer(inline.current, e.currentTarget, true);
          void e.currentTarget.play().catch(() => {}); // native play remains available
        }} onError={() => setFailed(true)} />}
    </MediaViewer>, document.body)}
  </div>;
}
