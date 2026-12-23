import { useContext, useEffect, useRef, useState } from 'react';
import type { FileRef } from '../../../shared/attachments.ts';
import { chatFile } from '../bridge.ts';
import { chatMediaUrl, MediaSession } from './ChatMedia.tsx';
import { ChatVideo } from './ChatVideo.tsx';

export function SentVideo({ file, item }: { file: FileRef; item: string }) {
  const session = useContext(MediaSession);
  const src = chatMediaUrl(session, file.path);
  const inline = useRef<HTMLVideoElement>(null);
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

  const external = (action: 'open' | 'reveal', text: string) =>
    <button type="button" className="t-btn ghost" title={file.path}
      data-chat-file={JSON.stringify([session, item, file.path, action])}
      onClick={async () => {
        inline.current?.pause();
        const result = await chatFile(session, item, file.path, action).catch(() => null);
        setError(result?.status === 'opened' ? '' : result?.status === 'missing' ? 'Video unavailable.' : 'Couldn’t open the file.');
      }}>{text}</button>;

  const notice = error || (incomplete ? 'Incomplete file. Only the beginning may play.' : failed ? 'Can’t play this video here.' : '');
  const fallback = <>{external('open', 'Open original')}{(failed || error) && external('reveal', 'Show in Finder')}</>;
  return <div className="sent-video">
    {failed && <div className="sent-video-name">{file.name}</div>}
    {!failed && <ChatVideo src={src} label={file.name} player={inline} onError={() => setFailed(true)}
      tools={<>{notice && <span role="status">{notice}</span>}{fallback}</>} />}
    {notice && <div role="status">{notice}</div>}
    <div className="sent-video-actions">{fallback}</div>
  </div>;
}
