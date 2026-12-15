import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { canOpenChatFile, type ChatFileAction, type ChatFileResult } from '../../../shared/chatFiles.ts';
import { formatSize } from '../../../shared/files.ts';
import { chatFile, revealFile } from '../bridge.ts';
import { Icon } from '../widgets/kit/Icon.tsx';
import { MediaSession } from './ChatMedia.tsx';
import './chatFile.css';

/** Only a completed assistant reply opts its Markdown into file actions and adaptive tables. */
export const ReplyItem = createContext<string | null>(null);

export function ChatFile({ file, label, citation, children }: { file: string; label: string; citation: boolean; children: ReactNode }) {
  const session = useContext(MediaSession);
  const item = useContext(ReplyItem);
  if (!session || !item) return children;
  if (citation) return <button type="button" className="md-link" title={`Show ${file} in Finder`}
    onClick={() => void revealFile(file).catch(() => {})}>{children}</button>;
  return <FileRow key={JSON.stringify([session, item, file])} session={session} item={item} file={file} label={label} />;
}

const messages = {
  available: '', cancelled: '', opened: '', saved: 'Saved', missing: 'File unavailable',
  exists: 'Name taken. Choose another name.', same: 'Original file. Choose another name.', error: 'Couldn’t access file',
};

function FileRow({ session, item, file, label }: { session: string; item: string; file: string; label: string }) {
  const name = file.slice(file.lastIndexOf('/') + 1);
  const [size, setSize] = useState<number>();
  const [status, setStatus] = useState<ChatFileResult['status']>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    void chatFile(session, item, file, 'info').then(result => {
      if (!current) return;
      if (result.status === 'available') setSize(result.size);
      setStatus(result.status);
    }, () => { if (current) setStatus('error'); });
    return () => { current = false; };
  }, [session, item, file]);

  const button = (action: Exclude<ChatFileAction, 'info'>, text: string) => (
    <button type="button" data-chat-file={JSON.stringify([session, item, file, action])}
      className={'chat-file-' + action} disabled={busy || !status || status === 'missing'}
      aria-label={`${text} ${name}`} title={action === 'reveal' ? 'Show in Finder' : action === 'save' ? 'Save As…' : 'Open in default app'}
      onClick={async () => {
        setBusy(true);
        try { setStatus((await chatFile(session, item, file, action)).status); }
        catch { setStatus('error'); }
        finally { setBusy(false); }
      }}>{action === 'save' && <Icon name="down" size={14} />}{text}</button>
  );
  return <span className="chat-file" title={label + '\n' + file}>
    <Icon name="file" size={18} />
    <span className="chat-file-info">
      <span className="chat-file-name">{name}</span>
      <span className="chat-file-meta">
        {status !== 'missing' && size !== undefined && <span>{formatSize(size)}</span>}
        {status !== 'missing' && <>{canOpenChatFile(file) && button('open', 'Open')}{button('reveal', 'Reveal')}</>}
        <span role="status">{status && messages[status]}</span>
      </span>
    </span>
    {button('save', 'Download')}
  </span>;
}
