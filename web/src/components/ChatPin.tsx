// The owner's index tab stays separate from a chat's operational state.
import { toggleChoice } from '../canvas/conversations.ts';

export function ChatPin({ id, title, pinned }: { id: string; title: string; pinned: boolean }) {
  const action = pinned ? 'Unpin' : 'Pin';
  return <span className="chat-pin-position">
    <button type="button" className="chat-pin" aria-label={`Pin ${title}`} aria-pressed={pinned}
      title={`${action} ${title}`} onPointerDown={e => e.stopPropagation()}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}
      onClick={e => { e.stopPropagation(); toggleChoice('pins', id); }}>
      <span aria-hidden="true">{pinned ? 'Pinned' : 'Pin'}</span>
    </button>
  </span>;
}
