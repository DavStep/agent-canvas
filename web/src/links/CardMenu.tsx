// A card's menu (right-click, or the menu key on a focused card): "Run after…", and for a card
// with a queued prompt, editing it, trying a failed one again, or taking the wait away. Fixed to
// the window like the zone menu, in the board menu's shape (.menu, .menu-item).
import { PointMenu } from '../components/Dropdown.tsx';
import { DotGlyph } from '../micro/DotGlyph.tsx';
import { CardIcon } from '../components/CardIcon.tsx';
import type { CardWait } from './links.ts';
import { AlarmIcon } from '../schedule/ScheduleBadge.tsx';

export interface CardMenuProps {
  name: string;
  at: { x: number; y: number };
  wait: CardWait | null;
  /** A failed run (not one blocked by an interrupted session) can be tried again. */
  failed: boolean;
  /** Opens "Run after…" for this card (or edits what it waits for). */
  onRunAfter(): void;
  onRemoveWait(): void;
  groups?: { id: string; label: string; choose(): void }[];
  onRetry(): void;
  /** Opens "Schedule a message…" for this chat (web/src/schedule); absent for a planned card. */
  onSchedule?(): void;
  pin?: { active: boolean; toggle(): void };
  presentation?: { kind: 'infra' | 'task'; toggle(): void; reset?: () => void };
  onArchive?(): void;
  onClose(): void;
}

export function CardMenu({ name, at, wait, failed, groups, onRunAfter, onRemoveWait, onRetry, onSchedule, pin, presentation, onArchive, onClose }: CardMenuProps) {
  const pick = (fn: () => void) => () => { onClose(); fn(); };

  return (
    <PointMenu at={at} label={`${name} actions`} className="menu card-menu" onClose={onClose}>
      <button type="button" role="menuitem" className="menu-item" onClick={pick(onRunAfter)}>
        <QueueIcon /><span className="name">{wait?.kind === 'wait' ? 'Edit what it waits for…' : 'Run after…'}</span>
      </button>
      {pin && <button type="button" role="menuitem" className="menu-item" onClick={pick(pin.toggle)}>
        <DotGlyph name="pin" /><span className="name">{pin.active ? 'Unpin chat' : 'Pin chat'}</span>
      </button>}
      {presentation && <button type="button" role="menuitem" className="menu-item" onClick={pick(presentation.toggle)}>
        <CardIcon name="command" /><span className="name">{presentation.kind === 'infra' ? 'Show as full chat card' : 'Show as infrastructure chip'}</span>
      </button>}
      {presentation?.reset && <button type="button" role="menuitem" className="menu-item" onClick={pick(presentation.reset)}>
        <span className="name">Use automatic presentation</span>
      </button>}
      {onSchedule && <button type="button" role="menuitem" className="menu-item" onClick={pick(onSchedule)}>
        <AlarmIcon /><span className="name">Schedule a message…</span>
      </button>}
      {groups?.map(group => <button key={group.id} type="button" role="menuitem" className="menu-item" onClick={pick(group.choose)}>
        <span className="name">{group.label}</span></button>)}
      {wait?.kind === 'wait' && failed && (
        <button type="button" role="menuitem" className="menu-item" onClick={pick(onRetry)}><span className="name">Try again</span></button>
      )}
      {wait && (
        <button type="button" role="menuitem" className="menu-item" onClick={pick(onRemoveWait)}>
          <span className="name">{wait.kind === 'message' ? ((wait.count ?? 1) > 1 ? `Cancel the ${wait.count} queued messages` : 'Cancel the queued message') : 'Remove the wait'}</span>
        </button>
      )}
      {onArchive && <>
        <div className="menu-sep" role="separator" />
        <button type="button" role="menuitem" className="menu-item" onClick={pick(onArchive)}>
          <CardIcon name="archive" /><span className="name">Archive chat</span>
        </button>
      </>}
    </PointMenu>
  );
}

/** A small queue glyph: three stacked rows, the top one leading. */
export function QueueIcon() {
  return <svg className="card-icon link-queue-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h7M2.5 8h11M2.5 12h11M12 2.5 13.5 4 12 5.5" /></svg>;
}
