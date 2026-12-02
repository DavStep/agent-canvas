// The owner's corner pin stays separate from a chat's operational state.
import { toggleChoice } from '../canvas/conversations.ts';
import { DotGlyph } from '../micro/DotGlyph.tsx';

export function ChatPin({ id, title, pinned }: { id: string; title: string; pinned: boolean }) {
  const action = pinned ? 'Unpin' : 'Pin';
  return <span className="chat-pin-position">
    <button type="button" className="chat-pin" aria-label={`Pin ${title}`} aria-pressed={pinned}
      title={`${action} ${title}`} onPointerDown={e => e.stopPropagation()}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}
      onClick={e => { e.stopPropagation(); toggleChoice('pins', id); }}>
      {pinned ? <DotGlyph name="pin" /> : <span aria-hidden="true">Pin</span>}
    </button>
  </span>;
}
