import { DotGlyph } from '../micro/DotGlyph.tsx';

/** A status mark. The card and rail menus own the pin action. */
export function ChatPin() {
  return <span className="chat-pin-anchor">
    <span className="chat-pin" role="img" aria-label="Pinned"><DotGlyph name="pin" /></span>
  </span>;
}

export function PinMenuItem({ pinned, onClick }: { pinned: boolean; onClick(): void }) {
  return <button type="button" role="menuitem" className="menu-item" onClick={onClick}>
    <DotGlyph name="pin" /><span className="name">{pinned ? 'Unpin chat' : 'Pin chat'}</span>
  </button>;
}
