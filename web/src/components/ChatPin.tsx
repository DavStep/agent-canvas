import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import { PointMenu } from './Dropdown.tsx';
import { toggleChoice, useConversations } from '../canvas/conversations.ts';
import { DotGlyph } from '../micro/DotGlyph.tsx';

/** A status mark. The card and rail menus own the pin action. */
export function ChatPin() {
  return <span className="chat-pin-anchor">
    <span className="chat-pin" role="img" aria-label="Pinned"><DotGlyph name="pin" /></span>
  </span>;
}

export function CompactPin() {
  return <span className="rail-pin" role="img" aria-label="Pinned" title="Pinned"><DotGlyph name="pin" /></span>;
}

export function Bookmark() {
  return <svg width="15" height="15" viewBox="0 0 15 15" fill="currentColor" aria-hidden="true">
    <path d="M2 2Q2 1 3 1H12Q13 1 13 2V14L7.5 10.5 2 14Z" />
  </svg>;
}

export const markLabel = 'Marked as needs attention';

export function AttentionMark() {
  return <span className="attention-mark" role="img" aria-label={markLabel} title={markLabel}><Bookmark /></span>;
}

function PinMenuItem({ pinned, onClick }: { pinned: boolean; onClick(): void }) {
  return <button type="button" role="menuitem" className="menu-item" onClick={onClick}>
    <DotGlyph name="pin" /><span className="name">{pinned ? 'Unpin chat' : 'Pin chat'}</span>
  </button>;
}

/** Both context menus use the same per-chat owner choices. A chat presented as
 * a command can still have an existing reminder cleared. */
export function ChatMenuItems({ id, canPin, onClose, onMark }: {
  id: string; canPin: boolean; onClose(): void; onMark?(): void;
}) {
  const { pins, attentionMarks } = useConversations();
  return <>
    {canPin && <PinMenuItem pinned={pins.includes(id)} onClick={() => { onClose(); toggleChoice('pins', id); }} />}
    <button type="button" role="menuitem" className="menu-item" onClick={() => {
      onClose();
      toggleChoice('attentionMarks', id);
      onMark?.();
    }}>
      <Bookmark /><span className="name">{attentionMarks?.includes(id) ? 'Clear attention mark' : 'Mark as needs attention'}</span>
    </button>
  </>;
}

/** A compact chat row owns its own actions, even when nested in another chat's card. */
export function useChatMenu(lookup: (id: string) => { label: string; canPin: boolean } | undefined, onMark?: () => void) {
  const [at, setAt] = useState<{ id: string; x: number; y: number } | null>(null);
  const close = () => setAt(null);
  const chat = at && lookup(at.id);
  const actions = (id: string) => ({
    onContextMenu(e: MouseEvent) {
      if (!lookup(id)) return;
      e.preventDefault();
      e.stopPropagation();
      setAt({ id, x: e.clientX, y: e.clientY });
    },
    onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
      if (!lookup(id)) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      setAt({ id, x: rect.left + 12, y: rect.bottom });
    },
  });
  const menu = at && chat && <PointMenu at={at} label={`${chat.label} actions`} className="menu card-menu" onClose={close}>
    <ChatMenuItems id={at.id} canPin={chat.canPin} onClose={close} onMark={onMark} />
  </PointMenu>;
  return { actions, menu };
}
