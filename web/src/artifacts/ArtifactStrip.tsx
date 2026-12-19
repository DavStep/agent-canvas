import { HatchRule } from '../micro/HatchRule.tsx';
// The Artifacts strip: on a session's card, small icons with counts; at the top of its chat, the
// same as named chips that open the viewer over the conversation. Both read only the counts main
// pushes (store.ts): no timer, no per-frame work, no image; a card with nothing kept draws nothing.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { hasArtifacts, lookTab, TAB_LABEL, tabsOf, type ArtifactCounts, type ArtifactTab } from '../../../shared/artifacts.ts';
import type { ChatItem } from '../../../shared/chat.ts';
import { EvidenceContext } from './InlineEvidence.tsx';
import { ArtifactsContext } from './context.ts';
import { turnEvidence } from './turnEvidence.ts';
import { useArtifactRecord } from './useArtifactRecord.ts';
import { ArtifactsPanel } from './ArtifactsPanel.tsx';
import { ArtifactIcon } from './icons.tsx';
import { openArtifacts, takeRequest, useArtifactCounts, useOpenRequest } from './store.ts';

/** A tab's count as the strip shows it ("3/5", "4"), or null for none. */
export function tabCount(tab: ArtifactTab, c: ArtifactCounts): string | null {
  if (tab === 'tasks') return c.tasks ? `${c.tasks.done}/${c.tasks.total}` : null;
  if (tab === 'diff') return String(c.files);
  if (tab === 'walkthrough') return c.media > 0 ? String(c.media) : null;
  return null;
}

/** The same, in words (a tooltip, a screen reader). */
export function tabTitle(tab: ArtifactTab, c: ArtifactCounts): string {
  if (tab === 'tasks' && c.tasks) return `Tasks · ${c.tasks.done} of ${c.tasks.total} done`;
  if (tab === 'diff') return `File changes · ${c.files} ${c.files === 1 ? 'file' : 'files'} changed`;
  if (tab === 'walkthrough') return c.media > 0 ? `Evidence · ${c.media} ${c.media === 1 ? 'screenshot or recording' : 'screenshots and recordings'}` : 'Evidence';
  return TAB_LABEL[tab];
}

/** The tab to show for a request: the one asked for when the session has it, else what exists. */
export function tabFor(asked: ArtifactTab, c: ArtifactCounts): ArtifactTab | null {
  const tabs = tabsOf(c);
  if (tabs.includes(asked)) return asked;
  return asked === 'walkthrough' ? lookTab(c) : tabs[0] ?? null;
}

/** On the card: icons with counts. A press opens the chat on that artifact (the click carries on
    to the card, which opens the chat). Not tab stops: the card is the tab stop, the chat's strip
    the keyboard's way in. */
export function CardArtifacts({ sessionId }: { sessionId: string }) {
  const c = useArtifactCounts(sessionId);
  if (!c || !hasArtifacts(c)) return null;
  return (
    <>
      <HatchRule className="section-rule" />
      <div className="card-artifacts" data-testid="card-artifacts" aria-label="Artifacts">
        {tabsOf(c).map((tab) => (
          <button key={tab} type="button" tabIndex={-1} className="card-artifact" title={tabTitle(tab, c)} aria-label={tabTitle(tab, c)} data-tab={tab}
            onPointerDown={(e) => e.stopPropagation()} onClick={() => openArtifacts(sessionId, tab)}>
            <ArtifactIcon name={tab} size={12} />{tabCount(tab, c)}
          </button>
        ))}
        {c.open > 0 && <span className="card-artifact is-open" title={`${c.open} open ${c.open === 1 ? 'comment' : 'comments'}`} aria-label={`${c.open} open ${c.open === 1 ? 'comment' : 'comments'}`}>
          <ArtifactIcon name="comment" size={12} />{c.open}
        </span>}
      </div>
    </>
  );
}

/** How long a chat opened on a "To look at" session waits for that session's artifacts to be read. */
const LOOK_WAIT_MS = 4000;

/** In the chat: the strip, and the viewer it opens. `look`: the session is waiting to be looked
    at, so its chat opens on the walkthrough (or, with none, on what exists). */
export function ChatArtifacts({ sessionId, sessionName, children, items, cwd, enabled = true, look = false, onLooked }: {
  sessionId: string;
  sessionName: string;
  children: ReactNode; items: ChatItem[]; cwd: string; enabled?: boolean;
  look?: boolean;
  onLooked?(): void;
}) {
  const all = useArtifactCounts(sessionId);
  const counts = enabled ? all : null;
  const request = useOpenRequest(sessionId);
  const [tab, setTab] = useState<ArtifactTab | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const record = useArtifactRecord(sessionId, sessionName, counts && (counts.walkthrough || counts.open || tab || filesOpen) ? counts.rev : undefined, filesOpen);
  const layout = useMemo(() => record.data ? turnEvidence(record.data, items, cwd) : null, [record.data, items, cwd]);
  const strip = useRef<HTMLDivElement>(null);
  /** Only the chat's opening goes to the walkthrough by itself; a turn that ends while the owner
      reads the chat leaves them where they are (the thread's "To look at" line opens it). */
  const wanted = useRef(look);
  useEffect(() => {
    const timer = setTimeout(() => { wanted.current = false; }, LOOK_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!counts) return;
    if (request) {
      const next = tabFor(request.tab, counts);
      if (next === 'walkthrough' || next === 'diff') {
        wanted.current = false;
        setTab(null);
        if (request.tab !== next) openArtifacts(sessionId, next);
        if (look) onLooked?.();
        return;
      }
      takeRequest(request);
      wanted.current = false;
      if (next) { setTab(next); if (look) onLooked?.(); }
      return;
    }
    if (wanted.current) {
      const next = lookTab(counts);
      if (!next) return;
      wanted.current = false;
      if (next === 'walkthrough' || next === 'diff') openArtifacts(sessionId, next);
      else setTab(next);
      onLooked?.();
    }
  // `look` and `onLooked` are read as they are when a request or the counts arrive.
  }, [counts, request]);

  const tabs = tabsOf(counts).filter(t => t === 'plan' || t === 'tasks');
  const close = () => {
    const was = tab;
    setTab(null);
    requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>(`[data-tab="${was}"]`)?.focus({ preventScroll: true }));
  };
  const evidence = useMemo(() => ({ data: record.data, layout, counts, request, filesOpen, setFilesOpen }),
    [record.data, layout, counts, request, filesOpen]);
  return <ArtifactsContext.Provider value={record.api}><EvidenceContext.Provider value={evidence}>
    {counts && tabs.length > 0 && <div ref={strip} className="af-strip" role="toolbar" aria-label="Artifacts" data-testid="chat-artifacts"><div className="af-strip-row">
      {tabs.map((t) => (
        <button key={t} type="button" className="af-chip" data-tab={t} title={tabTitle(t, counts)} onClick={() => setTab(t)}>
          <ArtifactIcon name={t} />{TAB_LABEL[t]}{tabCount(t, counts) && <span className="af-chip-count">{tabCount(t, counts)}</span>}
        </button>
      ))}
      {counts.open > 0 && <span className="af-strip-open" data-testid="open-comments" title={`${counts.open} open ${counts.open === 1 ? 'comment' : 'comments'}`}><ArtifactIcon name="comment" size={12} />{counts.open} open</span>}
    </div></div>}
    {children}
    {record.error && <p className="desk-note" role="alert">Could not read saved evidence: {record.error}</p>}
    {record.note && <p className="af-toast" role="status" data-testid="comment-note">{record.note}</p>}
    {counts && (tab === 'plan' || tab === 'tasks') && <ArtifactsPanel sessionId={sessionId} data={record.data} counts={counts} tab={tab} onTab={setTab} onClose={close} />}
  </EvidenceContext.Provider></ArtifactsContext.Provider>;
}
