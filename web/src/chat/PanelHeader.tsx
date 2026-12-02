import { MenuSurface, openMenuOnArrow } from '../components/Dropdown.tsx';
export { closeMenu } from '../components/Dropdown.tsx';
// The docked panel's header: one quiet row, as in the owner's reference video. On the left the
// title, which opens a menu when there is one to open (the canvas agent's threads: "New thread ⌄");
// on the right small icon buttons in one style: the chat's own tools (the preview toggle), "…" for
// the rest of its actions, then + (a new thread), ⤢ (wider, or full screen), – (back to the globe)
// and ×. What a chat is connected to, and other facts, live in those menus, not on a second line.
import { useId, type CSSProperties, type ReactNode, type Ref } from 'react';

export const PlusIcon = () => (
  <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.25v9.5M3.25 8h9.5" /></svg>
);
export const ExpandIcon = () => (
  <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" /></svg>
);
export const CollapseIcon = () => (
  <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 6.5h-4v-4M9.5 6.5 14 2M2.5 9.5h4v4M6.5 9.5 2 14" /></svg>
);
export const MinimiseIcon = () => (
  <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9" /></svg>
);
export const CloseIcon = () => (
  <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
);
export const MoreIcon = () => (
  <svg className="i is-filled" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.25" /><circle cx="8" cy="8" r="1.25" /><circle cx="12.5" cy="8" r="1.25" /></svg>
);
const ChevronIcon = () => (
  <svg className="i cs-chevron" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 6.25 8 9.75l3.5-3.5" /></svg>
);

/** A menu that opens under its button (a native popover, so Esc and a click outside close it). */
function useMenuIds(): { id: string; anchor: string } {
  const raw = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return { id: `cs-menu-${raw}`, anchor: `--cs-menu-${raw}` };
}

function Menu({ id, anchor, label, align, children }: { id: string; anchor: string; label: string; align: 'start' | 'end'; children: ReactNode }) {
  return (
    <MenuSurface id={id} className={`cs-menu is-${align}`} label={label} style={{ positionAnchor: anchor } as CSSProperties}>
      {children}
    </MenuSurface>
  );
}

export interface PanelHeaderProps {
  heading?: Ref<HTMLHeadingElement>;
  title: string;
  location?: string;
  /** Drawn before the title (the project orchestrator's creature). */
  mark?: ReactNode;
  /** The title opens this menu (⌄): the canvas agent's threads. */
  titleMenu?: { label: string; mark?: ReactNode; content: ReactNode };
  /** Icon buttons first on the right (the preview toggle). */
  tools?: ReactNode;
  /** The "…" menu's contents: the chat's other actions and its facts. */
  more?: ReactNode;
  /** + : a new thread. */
  onNew?: { label: string; run(): void; testId?: string };
  /** ⤢ : full screen, or a wider panel. */
  expand?: { label: string; pressed?: boolean; collapse?: boolean; run(): void };
  /** – : back to the globe, keeping what is going on (a call stays on). */
  onMinimise?(): void;
  /** × */
  onClose(): void;
  closeLabel?: string;
}

export function PanelHeader({ heading, title, location, mark, titleMenu, tools, more, onNew, expand, onMinimise, onClose, closeLabel }: PanelHeaderProps) {
  const threads = useMenuIds();
  const extra = useMenuIds();
  return (
    <header className="cs-bar">
      <div className={`cs-panel-row${location ? ' with-location' : ''}`}>
        {location && <span className="panel-location" title={location}>{location}</span>}
        <div className="cs-heading">
          {mark}
          <h1 ref={heading} tabIndex={-1} title={title}>
            {titleMenu ? (
              <button type="button" className="cs-title-btn" popoverTarget={threads.id} aria-label={`${title}: ${titleMenu.label}`}
                aria-haspopup="menu" onKeyDown={openMenuOnArrow} style={{ anchorName: threads.anchor } as CSSProperties}>
                {titleMenu.mark}<span className="cs-title-text">{title}</span><ChevronIcon />
              </button>
            ) : title}
          </h1>
          {titleMenu && <Menu id={threads.id} anchor={threads.anchor} label={titleMenu.label} align="start">{titleMenu.content}</Menu>}
        </div>
        <div className="cs-window">
          {tools}
          {more && (
            <>
              <button type="button" className="cs-icon" popoverTarget={extra.id} aria-label="More" title="More" aria-haspopup="menu" onKeyDown={openMenuOnArrow}
                style={{ anchorName: extra.anchor } as CSSProperties}><MoreIcon /></button>
              <Menu id={extra.id} anchor={extra.anchor} label="More" align="end">{more}</Menu>
            </>
          )}
          {onNew && <button type="button" className="cs-icon" aria-label={onNew.label} title={onNew.label} data-testid={onNew.testId} onClick={onNew.run}><PlusIcon /></button>}
          {expand && (
            <button type="button" className="cs-icon" aria-label={expand.label} title={expand.label} aria-pressed={expand.pressed} onClick={expand.run}>
              {expand.collapse ? <CollapseIcon /> : <ExpandIcon />}
            </button>
          )}
          {onMinimise && <button type="button" className="cs-icon" aria-label="Minimise" title="Minimise to the globe (⌘J)" onClick={onMinimise}><MinimiseIcon /></button>}
          <button type="button" className="cs-icon" aria-label={closeLabel ?? 'Close chat'} title="Close" onClick={onClose}><CloseIcon /></button>
        </div>
      </div>
    </header>
  );
}

/** The meta line's parts, with dots between them. */
export function MetaLine({ parts }: { parts: string[] }) {
  return <>{parts.map((m, i) => <span key={i}>{i > 0 && <span className="sep">·</span>}{m}</span>)}</>;
}
