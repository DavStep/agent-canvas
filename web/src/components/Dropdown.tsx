import { createPortal } from 'react-dom';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { EXIT_MS, instant } from '../useClosing.ts';
import './dropdown.css';

const rowSelector = '[role="option"], [role="menuitem"], [role="menuitemradio"]';
function rows(panel: HTMLElement) {
  return [...panel.querySelectorAll<HTMLElement>(rowSelector)].filter(row =>
    !row.matches(':disabled, [aria-disabled="true"], [hidden]') && (row.tagName === 'SUMMARY' || !row.closest('details:not([open])')));
}

export function closeMenu(row: Element) {
  row.closest<HTMLElement>('[popover]')?.hidePopover?.();
}

export function openMenuOnArrow(e: KeyboardEvent<HTMLButtonElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const trigger = e.currentTarget;
  if (!trigger.popoverTargetElement) return;
  e.preventDefault();
  e.stopPropagation();
  (trigger.popoverTargetElement as HTMLElement).showPopover({ source: trigger });
}

/** Shared top-layer surface for both value pickers and menus containing commands. */
export function MenuSurface({ children, menuHint, className = '', ref, label, listbox, dialog, filter, anchorRef, onToggle, onBeforeToggle, style, ...props }:
  Omit<ComponentPropsWithRef<'div'>, 'children'> & { children: ReactNode | (() => ReactNode); label: string; menuHint?: string; listbox?: boolean; dialog?: boolean; filter?: string | false; anchorRef?: RefObject<HTMLButtonElement | null> }) {
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [present, setPresent] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [searchable, setSearchable] = useState(false);
  const [empty, setEmpty] = useState(false);
  const prefix = useRef({ text: '', at: 0 });
  const fallbackId = useId();
  const listId = props.id ? props.id + '-options' : fallbackId;

  const anchorName = '--menu-' + fallbackId.replace(/[^a-zA-Z0-9_-]/g, '');
  // A named anchor on a moving board control invalidates layout on every pan.
  // Register it only while the popover is in the top layer, including its exit.
  useLayoutEffect(() => {
    const trigger = anchorRef?.current;
    if (!present || !trigger) return;
    trigger.style.anchorName = anchorName;
    return () => { trigger.style.removeProperty('anchor-name'); };
  }, [present, anchorRef, anchorName]);

  // Keep the same rows and filter visible until the top layer has finished fading out.
  useEffect(() => {
    if (open || !present) return;
    const finish = () => { setPresent(false); setQuery(''); setSearchable(false); setEmpty(false); };
    if (instant()) { finish(); return; }
    const timer = window.setTimeout(finish, EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [open, present]);

  useLayoutEffect(() => {
    if (!open || dialog || !panel.current) return;
    const el = panel.current;
    const items = rows(el);
    const hasFilter = !!filter || (filter !== false && items.length > 8);
    setSearchable(hasFilter);
    // PointMenu focuses immediately. Don't undo a quick arrow key when the native toggle event follows.
    if (!hasFilter && !el.contains(document.activeElement)) (items.find(row => row.matches('[aria-selected="true"], [aria-current="true"], [aria-checked="true"]')) ?? items[0])?.focus();
  }, [open, filter, dialog]);
  useLayoutEffect(() => {
    if (open && searchable) search.current?.focus();
  }, [open, searchable]);

  // Commands can have their own live state, sections, links and disclosure rows.
  // Filter the mounted rows so their own handlers and accessible names are preserved.
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || !open || dialog) return;
    const text = query.trim().toLocaleLowerCase();
    const apply = () => {
      const items = [...el.querySelectorAll<HTMLElement>(rowSelector)];
      for (const row of items) row.hidden = !!text && !(row.dataset.search ?? row.textContent ?? '').toLocaleLowerCase().includes(text);
      setEmpty(!!text && !items.some(row => !row.hidden && (row.tagName === 'SUMMARY' || !row.closest('details:not([open])'))));
    };
    apply();
    if (!text) return;
    const observer = new MutationObserver(apply);
    observer.observe(el, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [query, open, children, dialog]);

  const navigate = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const field = e.target === search.current;
    const key = e.key;
    if (e.isDefaultPrevented() || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (key === 'Tab') { el.hidePopover(); return; }
    if (key === 'Escape') {
      e.preventDefault(); e.stopPropagation(); el.hidePopover(); return;
    }
    if (field && key.length === 1) { e.stopPropagation(); return; }
    const items = rows(el);
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (field && key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      // Run commands need a trusted activation of their own button.
      if (listbox) items[0]?.click();
      else items[0]?.focus();
      return;
    }
    let next: HTMLElement | undefined;
    if (key === 'ArrowDown') next = items[(index + 1) % items.length];
    else if (key === 'ArrowUp') next = items[index <= 0 ? items.length - 1 : index - 1];
    else if (!field && key === 'Home') next = items[0];
    else if (!field && key === 'End') next = items.at(-1);
    else if (!field && key.length === 1 && key !== ' ') {
      const now = performance.now();
      const char = key.toLocaleLowerCase();
      const last = now - prefix.current.at < 650 ? prefix.current.text : '';
      const text = last === char ? char : last + char;
      prefix.current = { text, at: now };
      const ordered = [...items.slice(index + 1), ...items.slice(0, index + 1)];
      next = ordered.find(row => (row.dataset.search ?? row.textContent ?? '').trim().toLocaleLowerCase().startsWith(text));
    } else return;
    e.preventDefault(); e.stopPropagation(); next?.focus();
  };
  return <div {...props} style={anchorRef ? { ...style, positionAnchor: anchorName } : style}
    onBeforeToggle={e => {
      if (e.target === e.currentTarget && anchorRef?.current) {
        if (e.newState === 'open') anchorRef.current.style.anchorName = anchorName;
        // A rapid open/close can finish before toggle mounts the menu rows.
        else if (!present) anchorRef.current.style.removeProperty('anchor-name');
      }
      onBeforeToggle?.(e);
    }} ref={node => {
    panel.current = node;
    if (typeof ref === 'function') return ref(node);
    if (ref) ref.current = node;
  }} popover="auto" className={`dropdown-menu ${className}`} onKeyDown={dialog ? undefined : navigate}
    onToggle={e => {
      if (e.target !== e.currentTarget) return;
      const shown = e.newState === 'open';
      setOpen(shown);
      if (shown) { setPresent(true); setQuery(''); prefix.current.text = ''; }
      onToggle?.(e);
    }}>
    {present && searchable && <input ref={search} className="dropdown-search" type="search" aria-label={filter || `Filter ${label}`}
      placeholder={filter || 'Filter…'} aria-controls={listId} value={query} onChange={e => setQuery(e.target.value)} />}
    <div id={listId} role={dialog ? 'dialog' : listbox ? 'listbox' : 'menu'} aria-label={label}>{typeof children === 'function' ? present && children() : children}</div>
    {present && menuHint && <p className="dropdown-empty">{menuHint}</p>}
    {present && empty && <p className="dropdown-empty" role="status">No matches</p>}
  </div>;
}

export type OptionInteractions = Pick<ComponentPropsWithRef<'button'>,
  'draggable' | 'onDragStart' | 'onDragOver' | 'onDragLeave' | 'onDragEnd' | 'onDrop' | 'onKeyDown' | 'onContextMenu' | 'onClickCapture' |
  'aria-haspopup' | 'aria-expanded' | 'aria-keyshortcuts' | 'aria-description' | 'title'>;

export interface DropdownOption {
  id: string; label: string; search?: string; icon?: ReactNode; detail?: string | number; /** Sits between the label and the detail. */ mark?: ReactNode; ariaLabel?: string; disabled?: boolean; style?: CSSProperties;
}

export function Dropdown({ label, value, options, onChange, optionInteractions, className = '', disabled, filter, icon, title, trailingIcon, display, description, menuHint }:
  { label: string; value: string; options: readonly DropdownOption[]; onChange(value: string): void; className?: string;
    optionInteractions?(option: DropdownOption): OptionInteractions | undefined;
    disabled?: boolean; filter?: string; icon?: ReactNode; title?: string; trailingIcon?: ReactNode; display?: ReactNode; menuHint?: string; description?: string }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const current = options.find(option => option.id === value);
  return <>
    <button type="button" ref={trigger} className={`dropdown-trigger ${className}`} role="combobox" aria-label={label}
      aria-expanded={open} aria-haspopup="listbox" aria-controls={id + '-options'} aria-description={description}
      style={current?.style} value={value} disabled={disabled} title={title ?? label} popoverTarget={id} onKeyDown={openMenuOnArrow}>
      {icon ?? current?.icon}<span className="dropdown-value">{display ?? current?.label ?? (value || label)}</span>
      {trailingIcon ?? <svg className="dropdown-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3"/></svg>}
    </button>
    <MenuSurface id={id} anchorRef={trigger} label={label} menuHint={menuHint} listbox filter={filter} onToggle={e => setOpen(e.newState === 'open')}>
      {() => options.map(option => <button key={option.id} type="button" role="option" aria-selected={option.id === value}
        className="dropdown-option" style={option.style} disabled={option.disabled} title={option.label} aria-label={option.ariaLabel} value={option.id} data-search={option.search ?? option.label} {...optionInteractions?.(option)} onClick={e => {
          closeMenu(e.currentTarget);
          onChange(option.id);
        }}>
        {option.icon}<span className="dropdown-value">{option.label}</span>
        {option.mark}
        {option.detail !== undefined && <small>{option.detail}</small>}
      </button>)}
    </MenuSurface>
  </>;
}

/** Keeps a menu of size w×h opened at (x, y) inside a window of vw×vh, with a margin. */
export function clampMenu(x: number, y: number, w: number, h: number, vw: number, vh: number, margin = 8): { x: number; y: number } {
  return {
    x: Math.max(margin, Math.min(x, vw - w - margin)),
    y: Math.max(margin, Math.min(y, vh - h - margin)),
  };
}

/** A context command menu, invoked at a pointer or a focused board item's coordinates. */
export function PointMenu({ at, label, className, onClose, children }: {
  at: { x: number; y: number }; label: string; className: string; onClose(): void; children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  useLayoutEffect(() => {
    const el = panel.current!;
    const back = document.activeElement;
    el.showPopover?.();
    const place = () => {
      const p = clampMenu(at.x, at.y, el.offsetWidth, el.offsetHeight, innerWidth, innerHeight);
      el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
    };
    place();
    rows(el)[0]?.focus();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    observer?.observe(el);
    const outside = (event: Event) => { if (!el.contains(event.target as Node)) latestClose.current(); };
    const blur = () => latestClose.current();
    window.addEventListener('resize', place);
    window.addEventListener('wheel', outside, { capture: true, passive: true });
    window.addEventListener('blur', blur);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('wheel', outside, true);
      window.removeEventListener('blur', blur);
      if (back instanceof HTMLElement && back.isConnected && (el.contains(document.activeElement) || document.activeElement === document.body)) back.focus({ preventScroll: true });
    };
  }, [at.x, at.y]);
  return createPortal(<MenuSurface ref={panel} label={label} className={className}
    onContextMenu={e => e.preventDefault()} onToggle={e => { if (e.newState === 'closed') onClose(); }}>
    {children}
  </MenuSurface>, document.body);
}
