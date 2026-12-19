// A session's artifacts, opened over its chat: Plan, Tasks, Diff and Walkthrough, each only when
// the session has one. Everything shown is fetched when this opens and dropped when it closes; the
// page keeps only counts for sessions that are not open (docs/memory-performance.md).
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { TAB_LABEL, tabsOf, isReviewDraft, type ArtifactCounts, type ArtifactTab, type CommentThread, type SessionArtifacts } from '../../../shared/artifacts.ts';
import { BlockView } from '../agui/Widget.tsx';
import { taskBlocks } from './blocks.ts';
import { CommentableDoc } from './Docs.tsx';
import { ArtifactIcon } from './icons.tsx';
import { artifactsBridge } from './store.ts';

const PLAN_SOURCE = { 'plan-mode': 'From plan mode', message: 'From a message that laid the plan out', todos: 'From its to-do list' } as const;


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

export function ArtifactsPanel({ sessionId, data, counts, tab, onTab, onClose }: {
  sessionId: string;
  data: SessionArtifacts | null;
  counts: ArtifactCounts;
  tab: ArtifactTab;
  onTab(tab: ArtifactTab): void;
  onClose(): void;
}) {
  const root = useRef<HTMLElement>(null);
  // A :has() on the desk invalidates the entire transcript each time React
  // updates the composer's textarea text node. Mark only actual panel changes.
  useLayoutEffect(() => {
    const desk = root.current?.parentElement;
    if (!desk?.matches('.desk')) return;
    desk.setAttribute('data-artifacts-open', '');
    return () => desk.removeAttribute('data-artifacts-open');
  }, []);
  useEffect(() => { root.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true }); }, []);

  const tabs = tabsOf(counts).filter(t => t === 'plan' || t === 'tasks');
  const shown = tabs.find(t => t === tab) ?? tabs[0] ?? null;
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
          {!data ? <p className="desk-note">Opening…</p>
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
            </div>}

      </div>
    </section>
  );
}
