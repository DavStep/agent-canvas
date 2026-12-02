// A session's artifacts, opened over its chat: Plan, Tasks, Diff and Walkthrough, each only when
// the session has one. Everything shown is fetched when this opens and dropped when it closes; the
// page keeps only counts for sessions that are not open (docs/memory-performance.md).
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { TAB_LABEL, tabsOf, isReviewDraft, type ArtifactCounts, type ArtifactTab, type CommentAnchor, type CommentThread, type SessionArtifacts } from '../../../shared/artifacts.ts';
import { BlockView } from '../agui/Widget.tsx';
import { taskBlocks } from './blocks.ts';
import { ArtifactsContext, type ArtifactsApi } from './context.ts';
import { DiffTab } from './DiffTab.tsx';
import { CommentableDoc } from './Docs.tsx';
import { ArtifactIcon } from './icons.tsx';
import { artifactsBridge } from './store.ts';
import { WalkthroughTab } from './WalkthroughTab.tsx';

const PLAN_SOURCE = { 'plan-mode': 'From plan mode', message: 'From a message that laid the plan out', todos: 'From its to-do list' } as const;

const clean = (err: unknown): string => (err as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');

/** The plan's own text already opens with its title as a heading. */
const titled = (markdown: string, title: string): boolean => {
  const first = markdown.split('\n').find((l) => l.trim() !== '') ?? '';
  return /^#{1,6}\s/.test(first) && first.replace(/^#{1,6}\s+/, '').trim() === title.trim();
};

/** Open threads per tab, for the small count beside each tab's name. */
function openByTab(threads: readonly CommentThread[]): Partial<Record<ArtifactTab, number>> {
  const out: Partial<Record<ArtifactTab, number>> = {};
  for (const t of threads) {
    if (t.resolved || isReviewDraft(t)) continue;
    const tab: ArtifactTab = t.anchor.kind === 'diff' ? 'diff' : t.anchor.kind === 'media' ? 'walkthrough' : t.anchor.where;
    out[tab] = (out[tab] ?? 0) + 1;
  }
  return out;
}

export function ArtifactsPanel({ sessionId, sessionName, counts, tab, onTab, onClose }: {
  sessionId: string;
  sessionName: string;
  counts: ArtifactCounts;
  tab: ArtifactTab;
  onTab(tab: ArtifactTab): void;
  onClose(): void;
}) {
  const [data, setData] = useState<SessionArtifacts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  const asked = useRef(0);

  // Read when opened, and again when main says the session's artifacts changed.
  useEffect(() => {
    if (data && data.rev >= counts.rev) return;
    const n = ++asked.current;
    artifactsBridge()?.get(sessionId).then(
      (got) => { if (n === asked.current) { setData(got); setError(null); } },
      (err: unknown) => { if (n === asked.current) setError(clean(err)); },
    );
  // `data` is left out: it is what this effect sets.
  }, [sessionId, counts.rev]);

  useEffect(() => { root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true }); }, []);

  const setThreads = useCallback((comments: CommentThread[]) => setData((d) => (d ? { ...d, comments } : d)), []);
  const api = useMemo<ArtifactsApi>(() => {
    const bridge = artifactsBridge();
    const need = () => { if (!bridge) throw new Error('Comments are not available here.'); return bridge; };
    return {
      sessionId, sessionName, threads: data?.comments ?? [],
      comment: async (anchor: CommentAnchor, text: string, draft?: boolean) => { const r = await need().comment({ sessionId, text, anchor, draft }); setThreads(r.comments); setNote(r.note); },
      editReviewDraft: async (id, text) => { setThreads(await need().editReviewDraft(sessionId, id, text)); },
      sendReview: async entries => { const r = await need().sendReview(sessionId, entries); setThreads(r.comments); setNote(r.note); },
      reply: async (thread, text) => { const r = await need().comment({ sessionId, text, thread }); setThreads(r.comments); setNote(r.note); },
      resolve: async (thread, resolved) => { setThreads(await need().resolve(sessionId, thread, resolved)); },
      remove: async (thread) => { setThreads(await need().remove(sessionId, thread)); },
    };
  }, [sessionId, sessionName, data?.comments, setThreads]);

  // What a comment's sending said, for a moment.
  useEffect(() => {
    if (note === null) return;
    const timer = setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(timer);
  }, [note]);

  const tabs = tabsOf(counts);
  const shown: ArtifactTab | null = tabs.includes(tab) ? tab : tabs[0] ?? null;
  const open = openByTab(data?.comments ?? []);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose(); return; }
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && (e.target as HTMLElement).getAttribute('role') === 'tab' && shown) {
      e.preventDefault();
      const next = tabs[(tabs.indexOf(shown) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]!;
      onTab(next);
      requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[role="tab"][data-tab="${next}"]`)?.focus());
    }
  };

  return (
    <section ref={root} className="af-panel" data-testid="artifacts-panel" aria-label="Artifacts" onKeyDown={onKeyDown}>
      <header className="af-panel-top">
        <button type="button" className="cs-icon" aria-label="Back to the chat" title="Back to the chat" data-testid="artifacts-close" onClick={onClose}><ArtifactIcon name="back" size={16} /></button>
        <div className="af-tabs" role="tablist" aria-label="Artifacts">
          {tabs.map((t) => (
            <button key={t} type="button" role="tab" id={`af-tab-${t}`} data-tab={t} aria-selected={t === shown} aria-controls="af-tabpanel" tabIndex={t === shown ? 0 : -1}
              className="af-tab" onClick={() => onTab(t)}>
              <ArtifactIcon name={t} />{TAB_LABEL[t]}
              {open[t] ? <span className="af-tab-open" title={`${open[t]} open ${open[t] === 1 ? 'comment' : 'comments'}`}><ArtifactIcon name="comment" size={10} />{open[t]}</span> : null}
            </button>
          ))}
        </div>
        {data?.dir && <button type="button" className="cs-icon" aria-label="Open the artifacts folder" title="Open the artifacts folder" onClick={() => { artifactsBridge()?.reveal(sessionId).catch(() => {}); }}>
          <ArtifactIcon name="folder" size={16} />
        </button>}
      </header>
      <div className="af-body" id="af-tabpanel" role="tabpanel" aria-labelledby={shown ? `af-tab-${shown}` : undefined} tabIndex={-1}>
        <ArtifactsContext.Provider value={api}>
          {error !== null && !data ? <p className="desk-note" role="alert">Could not read this session's artifacts: {error}</p>
            : !data ? <p className="desk-note">Opening…</p>
            : shown === null ? <p className="desk-note">Nothing is kept for this session yet.</p>
            : <div className="af-col" key={shown}>
              {shown === 'plan' && (data.plan
                ? <><header className="af-walk-top">{!titled(data.plan.markdown, data.plan.title) && <h2>{data.plan.title}</h2>}<p className="af-hint">{PLAN_SOURCE[data.plan.source]}. Select any text to comment on it.</p></header>
                  <CommentableDoc where="plan" markdown={data.plan.markdown} /></>
                : <p className="af-note">This session has no plan.</p>)}
              {shown === 'tasks' && (data.tasks && data.tasks.items.length > 0
                ? <div className="af-tasks" data-testid="artifact-tasks"><header className="af-walk-top"><h2>Tasks</h2><p className="af-hint">The session's own list, as it stands now.</p></header>
                  {taskBlocks(data.tasks).map((b, i) => <BlockView key={i} block={b} />)}</div>
                : <p className="af-note">This session has no task list.</p>)}
              {shown === 'diff' && (data.files.length > 0 || data.comments.some(t => t.anchor.kind === 'diff') ? <DiffTab files={data.files} /> : <p className="af-note">This session has changed no files here.</p>)}
              {shown === 'walkthrough' && (data.walkthrough ? <WalkthroughTab walkthrough={data.walkthrough} artifacts={data} /> : <p className="af-note">This session has no walkthrough: it saved no screenshots or recordings and ran no checks.</p>)}
            </div>}
        </ArtifactsContext.Provider>
      </div>
      {note !== null && <p className="af-toast" role="status" data-testid="comment-note">{note}</p>}
    </section>
  );
}
