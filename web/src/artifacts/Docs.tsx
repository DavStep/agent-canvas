// A plan or a walkthrough's summary as text the owner can comment on: select any part of it, and
// the comment is anchored to those words. Open threads' words are marked in the text (the CSS
// Custom Highlight API: no element is added to the session's own content), and each thread sits
// under the section it is about. The text itself is drawn by the chat's sanitising Markdown.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { findQuote, type CommentAnchor, type CommentThread } from '../../../shared/artifacts.ts';
import { Markdown } from '../chat/Markdown.tsx';
import { CommentBox, ThreadView } from './Comments.tsx';
import { useArtifactsApi } from './context.ts';
import { ArtifactIcon } from './icons.tsx';
import { anchorOfSelection, collapseText, rangeAt, textOf } from './textRange.ts';

/** Markdown cut at its headings (outside code fences): the sections threads sit under. */
export function splitSections(markdown: string): string[] {
  const out: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const mark = /^\s{0,3}(```+|~~~+)/.exec(line)?.[1] ?? null;
    if (mark) fence = fence === null ? mark[0]! : mark[0] === fence ? null : fence;
    if (fence === null && !mark && /^#{1,6}\s/.test(line) && current.some((l) => l.trim() !== '')) { out.push(current.join('\n')); current = []; }
    current.push(line);
  }
  if (current.some((l) => l.trim() !== '')) out.push(current.join('\n'));
  return out;
}

type TextAnchor = Extract<CommentAnchor, { kind: 'text' }>;
interface Draft { anchor: TextAnchor; section: number }

const HIGHLIGHT = 'af-anchor';
const HIGHLIGHT_ON = 'af-anchor-on';
const highlights = (): Map<string, unknown> | null => (typeof CSS !== 'undefined' && 'highlights' in CSS ? (CSS as unknown as { highlights: Map<string, unknown> }).highlights : null);
const makeHighlight = (ranges: Range[]): unknown => new (window as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight(...ranges);

export function CommentableDoc({ where, markdown }: { where: 'plan' | 'walkthrough'; markdown: string }) {
  const api = useArtifactsApi();
  const sections = useMemo(() => splitSections(markdown), [markdown]);
  const threads = useMemo(() => api.threads.filter((t): t is CommentThread & { anchor: TextAnchor } => t.anchor.kind === 'text' && t.anchor.where === where), [api.threads, where]);
  const roots = useRef<(HTMLDivElement | null)[]>([]);
  const ranges = useRef(new Map<string, Range>());
  /** Each thread's section, or -1 when its words are gone from the text. */
  const [placed, setPlaced] = useState<Record<string, number>>({});
  const [pick, setPick] = useState<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const liveRoots = (): HTMLDivElement[] => roots.current.slice(0, sections.length).filter((r): r is HTMLDivElement => r !== null);

  // Where each thread's words are now.
  useLayoutEffect(() => {
    const els = liveRoots();
    const hay = textOf(els);
    const next: Record<string, number> = {};
    ranges.current.clear();
    for (const t of threads) {
      const at = findQuote(hay, t.anchor);
      const range = at === -1 ? null : rangeAt(els, at, collapseText(t.anchor.quote).length);
      next[t.id] = range ? els.findIndex((r) => r.contains(range.startContainer)) : -1;
      if (range) ranges.current.set(t.id, range);
    }
    setPlaced((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    const reg = highlights();
    if (!reg) return;
    const open = threads.filter((t) => !t.resolved && t.id !== lit).flatMap((t) => ranges.current.get(t.id) ?? []);
    const on = lit !== null ? [ranges.current.get(lit)].filter((r): r is Range => r !== undefined) : [];
    if (open.length > 0) reg.set(HIGHLIGHT, makeHighlight(open)); else reg.delete(HIGHLIGHT);
    if (on.length > 0) reg.set(HIGHLIGHT_ON, makeHighlight(on)); else reg.delete(HIGHLIGHT_ON);
    return () => { reg.delete(HIGHLIGHT); reg.delete(HIGHLIGHT_ON); };
  }, [threads, sections, lit]);

  // A selection inside the text offers "Comment" beside it.
  useEffect(() => {
    let frame = 0;
    const onSelection = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const sel = document.getSelection();
        const box = host.current;
        const range = sel && sel.rangeCount > 0 && !sel.isCollapsed ? sel.getRangeAt(0) : null;
        const els = liveRoots();
        if (!box || !range || !els.some((r) => r.contains(range.startContainer)) || !els.some((r) => r.contains(range.endContainer)) || range.toString().trim() === '') { setPick(null); return; }
        const rects = range.getClientRects();
        const last = rects[rects.length - 1] ?? range.getBoundingClientRect();
        const frameRect = box.getBoundingClientRect();
        setPick({ x: Math.min(Math.max(8, last.right - frameRect.left), frameRect.width - 96), y: last.bottom - frameRect.top + 6 });
      });
    };
    document.addEventListener('selectionchange', onSelection);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('selectionchange', onSelection); };
  }, [sections]);

  const start = () => {
    const sel = document.getSelection();
    const els = liveRoots();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const anchor = anchorOfSelection(where, els, range);
    if (!anchor) return;
    const section = Math.max(0, els.findIndex((r) => r.contains(range.endContainer)));
    sel.removeAllRanges();
    setPick(null);
    setDraft({ anchor, section });
  };

  const show = (id: string) => {
    const range = ranges.current.get(id);
    const el = range?.startContainer.parentElement;
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const thread = (t: CommentThread & { anchor: TextAnchor }, outdated = false) => (
    <ThreadView key={t.id} thread={t} label={where === 'plan' ? 'the plan' : 'the walkthrough'} outdated={outdated} onPoint={(on) => setLit((cur) => (on ? t.id : cur === t.id ? null : cur))}
      quote={outdated ? t.anchor.quote : <button type="button" className="af-quote-jump" onClick={() => show(t.id)} title="Show it in the text">{t.anchor.quote}</button>} />
  );
  const gone = threads.filter((t) => placed[t.id] === -1);

  return (
    <div className="af-doc" ref={host} data-testid={`artifact-${where}-text`}>
      {sections.map((text, i) => (
        <div key={i} className="af-section">
          <div ref={(el) => { roots.current[i] = el; }} className="af-section-text"><Markdown text={text} /></div>
          {threads.filter((t) => (placed[t.id] ?? sections.length - 1) === i).map((t) => thread(t))}
          {draft?.section === i && (
            <div className="af-draft">
              <div className="af-quote">{draft.anchor.quote}</div>
              <CommentBox label={`Comment on the selected text of ${where === 'plan' ? 'the plan' : 'the walkthrough'}`} onCancel={() => setDraft(null)}
                onSubmit={async (said) => { await api.comment(draft.anchor, said); setDraft(null); }} />
            </div>
          )}
        </div>
      ))}
      {gone.length > 0 && <div className="af-section"><h4 className="af-sub">On text that has changed since</h4>{gone.map((t) => thread(t, true))}</div>}
      {pick && !draft && (
        <button type="button" className="af-pick" style={{ left: pick.x, top: pick.y }} data-testid="comment-selection"
          onMouseDown={(e) => e.preventDefault()} onClick={start}>
          <ArtifactIcon name="comment" size={12} />Comment
        </button>
      )}
    </div>
  );
}
