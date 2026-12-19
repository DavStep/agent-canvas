// Session ids in a reply ("codex:01a2…", a bare UUID) are names nobody can read. Where one names
// a session on the canvas, the reply shows that session's title as a chip that opens its chat,
// the same chip as under a delegated turn's divider. An id the canvas does not know stays as it
// was written. Thread's host provides the lookup; without one (a widget, a comment) nothing changes.
import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';
import type { SessionView } from '../../../shared/types.ts';
import { titleOf } from '../briefing.ts';

export interface SessionLinks {
  /** The session's title, or null when no session on the canvas has this id. */
  title(id: string): string | null;
  /** Opens its chat. */
  open(id: string, trigger: HTMLButtonElement, keyboard: boolean): void;
}

export const SessionLinksContext = createContext<SessionLinks | null>(null);

/** An id as a reply writes it: a provider-prefixed one, or a bare UUID. */
const ID = '(?:(?:codex|acp):)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const WHOLE = new RegExp(`^${ID}$`, 'i');
const IN_TEXT = new RegExp(`(?<![\\w:-])${ID}(?![\\w-])`, 'gi');

export const looksLikeSessionId = (text: string): boolean => WHOLE.test(text.trim());

/** Splits text around the ids in it; ids are the odd entries. */
export function splitSessionIds(text: string): string[] {
  const out: string[] = [];
  let at = 0;
  for (const m of text.matchAll(IN_TEXT)) {
    out.push(text.slice(at, m.index), m[0]);
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return out;
}

/** The lookup for a chat's replies. Stable while no session's id or title changes, so the
    memoized replies are not drawn again on every streamed token. */
export function useSessionLinks(sessions: readonly SessionView[], open: (id: string, trigger: HTMLButtonElement, keyboard: boolean) => void): SessionLinks {
  const latest = useRef(open);
  latest.current = open;
  const key = useMemo(() => sessions.map((s) => `${s.id}\t${titleOf(s)}`).join('\n'), [sessions]);
  return useMemo(() => {
    const titles = new Map<string, string>();
    for (const line of key === '' ? [] : key.split('\n')) {
      const tab = line.indexOf('\t');
      titles.set(line.slice(0, tab), line.slice(tab + 1));
    }
    // A Codex thread id is the card id without its prefix; a reply may write either.
    const idOf = (id: string) => (titles.has(id) ? id : titles.has(`codex:${id}`) ? `codex:${id}` : null);
    return {
      title: (id) => { const k = idOf(id.trim()); return k === null ? null : titles.get(k)!; },
      open: (id, trigger, keyboard) => { const k = idOf(id.trim()); if (k !== null) latest.current(k, trigger, keyboard); },
    };
  }, [key]);
}

const Arrow = () => <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 5h7M5.5 2l3 3-3 3" /></svg>;

function Chip({ id, links, title }: { id: string; links: SessionLinks; title: string }) {
  return <button type="button" className="t-handoff md-session" title={`Open ${title}`}
    onClick={(e) => links.open(id, e.currentTarget, e.detail === 0)}><Arrow /><span>{title}</span></button>;
}

/** A `code span`: the session's chip when it is a known session's id, else the code. */
export function CodeOrSession({ text }: { text: string }): ReactNode {
  const links = useContext(SessionLinksContext);
  const title = links && looksLikeSessionId(text) ? links.title(text) : null;
  return title !== null ? <Chip id={text} links={links!} title={title} /> : <code>{text}</code>;
}

/** Plain text with each known session's id as its chip. */
export function TextWithSessions({ text }: { text: string }): ReactNode {
  const links = useContext(SessionLinksContext);
  if (!links) return text;
  const parts = splitSessionIds(text);
  if (parts.length === 1) return text;
  return parts.map((part, i) => {
    if (i % 2 === 0) return part;
    const title = links.title(part);
    return title === null ? part : <Chip key={i} id={part} links={links} title={title} />;
  });
}
