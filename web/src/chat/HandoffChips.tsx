// Under a delegated turn's divider: where the work went, a chip per session. A chip opens that
// session's chat; one whose session is gone (or not started yet: a task queued for later) shows
// its name and cannot be pressed.
import type { Handoff } from '../../../shared/delegation.ts';

const Arrow = () => <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 5h7M5.5 2l3 3-3 3" /></svg>;

export function HandoffChips({ handoffs, title, onOpen }: {
  handoffs: readonly Handoff[];
  /** A session's title, or null when there is no such session (any more). */
  title?: (id: string) => string | null;
  onOpen?: (id: string, trigger: HTMLButtonElement, keyboard: boolean) => void;
}) {
  return <ul className="t-handoffs" aria-label="Handed to">
    {handoffs.map((h) => {
      const live = h.id !== null ? title?.(h.id) ?? null : null;
      const name = live ?? h.name ?? (h.id ? `Session ${h.id.slice(0, 8)}` : 'A queued task');
      const key = h.id ?? `name:${h.name}`;
      return <li key={key}>
        {live !== null && onOpen
          ? <button type="button" className="t-handoff" title={`Open ${name}`} onClick={e => onOpen(h.id!, e.currentTarget, e.detail === 0)}><Arrow /><span>{name}</span></button>
          : <span className="t-handoff is-gone" title={h.id ? `${name} is no longer on the canvas` : `${name}: not started yet`}><Arrow /><span>{name}</span></span>}
      </li>;
    })}
  </ul>;
}
