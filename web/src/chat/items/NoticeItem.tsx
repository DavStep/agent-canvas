// A line from the app or the engine: info (stopped), warn (opened in another app), error (crashed).
import { citationPath } from '../../../../shared/chatFiles.ts';
import { mediaLinkPattern } from '../../../../shared/chatMedia.ts';
import { CodeOrSession } from '../sessionLinks.tsx';
import { memo } from 'react';
import type { ChatItem } from '../../../../shared/chat.ts';

/** Drawn again only when its props change: unchanged items keep their identity (applyUpdate),
    so a streaming chat redraws only the item that grows. */
export const NoticeItem = memo(function NoticeItem({ item }: { item: Extract<ChatItem, { kind: 'notice' }> }) {
  // A worker excerpt points back to its own chat. Keep the label here without
  // exposing a local path or granting file actions to the receiving session.
  const text = item.worker ? item.text.replace(mediaLinkPattern, (link, label, target) =>
    citationPath(target) ? label : link) : item.text;
  return (
    <div className={`t-notice is-${item.level}`} role={item.level === 'info' ? undefined : 'status'}>
      <i aria-hidden="true" />
      <span>{text}{item.worker && <> · <CodeOrSession text={item.worker} /></>}</span>
    </div>
  );
});
