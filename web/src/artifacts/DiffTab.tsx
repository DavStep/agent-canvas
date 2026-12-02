// The files a session changed, one diff per file, with comments on a line or a run of lines:
// press a line number (drag, or Shift-click, for a range). A thread sits under its last line, and
// is found again by the lines' own text when the session edits the file further.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { diffQuotes, findDiffLines, isReviewDraft, lineRange, MAX_DIFF_QUOTE_LINES, type ChangedFile, type CommentAnchor, type CommentThread, type DiffQuote } from '../../../shared/artifacts.ts';
import { BlockView } from '../agui/Widget.tsx';
import { filesBlock } from './blocks.ts';
import { CommentBox, ThreadView } from './Comments.tsx';
import { useArtifactsApi } from './context.ts';

type DiffAnchor = Extract<CommentAnchor, { kind: 'diff' }>;
type DiffThread = CommentThread & { anchor: DiffAnchor };

/** Lines drawn at first for one file; the rest on request (a whole new file can be thousands). */
const FIRST_LINES = 400;
const SIGN = { ' ': ' ', '+': '+', '-': '−' } as const;
const KIND = { ' ': 'ctx', '+': 'add', '-': 'del' } as const;

/** The picked run, kept inside one hunk and within what a comment may quote. */
export function pickRange(lines: readonly (DiffQuote | null)[], anchor: number, to: number): { from: number; to: number } | null {
  if (!lines[anchor]) return null;
  const step = to >= anchor ? 1 : -1;
  let end = anchor;
  for (let i = anchor; step > 0 ? i <= to : i >= to; i += step) {
    if (!lines[i] || Math.abs(i - anchor) >= MAX_DIFF_QUOTE_LINES) break;
    end = i;
  }
  return { from: Math.min(anchor, end), to: Math.max(anchor, end) };
}

function FileDiff({ file, threads, reviewing }: { file: ChangedFile; threads: readonly DiffThread[]; reviewing: boolean }) {
  const api = useArtifactsApi();
  const lines = useMemo(() => diffQuotes(file.unified), [file.unified]);
  const [all, setAll] = useState(false);
  const [pick, setPick] = useState<{ anchor: number; from: number; to: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [lit, setLit] = useState<string | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  // A file that changed under an unsent comment: the picked lines may no longer be those lines.
  useEffect(() => { setPick(null); }, [file.unified]);

  const placed = useMemo(() => threads.map((t) => {
    const at = findDiffLines(file.unified, t.anchor.lines);
    return { thread: t, from: at, to: at === -1 ? -1 : at + t.anchor.lines.length - 1 };
  }), [threads, file.unified]);
  const under = (i: number) => placed.filter((p) => p.to === i);
  const noted = (i: number) => placed.some((p) => p.from !== -1 && i >= p.from && i <= p.to && (!p.thread.resolved || p.thread.id === lit));
  const shown = all ? lines.length : Math.min(lines.length, Math.max(FIRST_LINES, ...placed.map((p) => p.to + 1)));

  const choose = (anchor: number, to: number) => { const r = pickRange(lines, anchor, to); if (r) setPick({ anchor, ...r }); };
  const onDown = (e: PointerEvent, i: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).focus();
    if (e.shiftKey && pick) { choose(pick.anchor, i); return; }
    choose(i, i);
    setDragging(true);
    const up = () => { setDragging(false); window.removeEventListener('pointerup', up); stop.current = null; };
    window.addEventListener('pointerup', up);
    stop.current = up;
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(e.shiftKey && pick ? pick.anchor : i, i); }
    if (e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && pick) { e.preventDefault(); choose(pick.anchor, (e.key === 'ArrowDown' ? pick.to : pick.from) + (e.key === 'ArrowDown' ? 1 : -1)); }
  };
  const picked = pick ? lines.slice(pick.from, pick.to + 1).filter((l): l is DiffQuote => l !== null) : [];
  const submitComment = async (text: string, draft: boolean) => {
    await api.comment({ kind: 'diff', file: file.path, lines: picked }, text, draft || undefined);
    setPick(null);
  };
  const firstHunk = lines.indexOf(null);
  const gone = placed.filter((p) => p.from === -1);

  return (
    <section className="af-file" data-testid="artifact-file" data-file={file.path} aria-label={`Changes to ${file.path}`}>
      <header className="af-file-top">
        <span className="af-file-path" title={file.path}>{file.path}</span>
        <span className="agui-delta"><b className="is-add">+{file.added}</b> <b className="is-del">−{file.removed}</b></span>
        {file.edits > 1 && <span className="af-file-edits">{file.edits} edits</span>}
      </header>
      {file.unified.trim() === ''
        ? <p className="af-note">This file's diff was too large to keep. Its line counts are above.</p>
        : (
          <div className={`t-diff af-diff${dragging ? ' is-picking' : ''}`}>
            {lines.slice(0, shown).map((l, i) => (l === null
              ? i === firstHunk ? null : <div key={i} className="ln gap" aria-hidden="true"><span className="no">⋯</span></div>
              : (
                <div key={i} className="af-ln-wrap">
                  <div className={`ln ${KIND[l.sign]}${pick && i >= pick.from && i <= pick.to ? ' is-picked' : ''}${noted(i) ? ' is-noted' : ''}`}
                    onPointerEnter={dragging && pick ? () => choose(pick.anchor, i) : undefined}>
                    <button type="button" className="no" aria-label={`Comment on line ${l.no}`} aria-pressed={pick ? i >= pick.from && i <= pick.to : false}
                      data-testid="diff-line" onPointerDown={(e) => onDown(e, i)} onKeyDown={(e) => onKey(e, i)}>{l.no}</button>
                    <span className="sg">{SIGN[l.sign]}</span>
                    <span className="tx">{l.text}</span>
                  </div>
                  {under(i).map((p) => <ThreadView key={p.thread.id} thread={p.thread} label={lineRange(p.thread.anchor.lines)} onPoint={(on) => setLit((cur) => (on ? p.thread.id : cur === p.thread.id ? null : cur))} />)}
                  {pick && !dragging && pick.to === i && (
                    <div className="af-draft">
                      <CommentBox label={`Comment on ${lineRange(picked)} of ${file.path}`} placeholder={`Comment on ${lineRange(picked)}…`} onCancel={() => setPick(null)}
                        submit={reviewing ? 'Add to review' : 'Send now'} hint={reviewing ? 'Sent together when you submit the review' : ''}
                        onAddToReview={reviewing ? undefined : text => submitComment(text, true)}
                        onSubmit={text => submitComment(text, reviewing)} />
                    </div>
                  )}
                </div>
              )))}
            {shown < lines.length && <button type="button" className="af-link af-more" onClick={() => setAll(true)}>Show {lines.length - shown} more lines</button>}
          </div>
        )}
      {file.truncated && <p className="af-note">Some of this file's later changes were too large to keep.</p>}
      {gone.length > 0 && <div className="af-gone"><h4 className="af-sub">On lines that have changed since</h4>
        {gone.map((p) => <ThreadView key={p.thread.id} thread={p.thread} label={lineRange(p.thread.anchor.lines)} outdated
          quote={<pre className="af-quote-code">{p.thread.anchor.lines.map((l) => `${l.sign}${l.text}`).join('\n')}</pre>} />)}
      </div>}
    </section>
  );
}

export function DiffTab({ files }: { files: readonly ChangedFile[] }) {
  const api = useArtifactsApi();
  const threads = useMemo(() => api.threads.filter((t): t is DiffThread => t.anchor.kind === 'diff'), [api.threads]);
  const drafts = threads.filter(isReviewDraft);
  const panel = useRef<HTMLDivElement>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    const unfinished = Array.from(panel.current?.querySelectorAll<HTMLTextAreaElement>('.af-box textarea') ?? [])
      .find(box => box.value.trim() !== '' || box.closest('[data-review-draft]'));
    if (unfinished) {
      setError('Save or cancel the open comment before sending your review.');
      unfinished.focus();
      return;
    }
    setError(null);
    setSending(true);
    try { await api.sendReview(drafts.map(t => ({ id: t.id, text: t.messages[0]!.text }))); }
    catch (err) { setError((err as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')); }
    finally { setSending(false); }
  };
  const summary = files.length > 1 ? filesBlock(files) : null;
  // Comments on a file the session's diff no longer lists are still shown.
  const orphans = threads.filter((t) => !files.some((f) => f.path === t.anchor.file));
  return (
    <div ref={panel} className="af-diffs" data-testid="artifact-diff">
      <p className="af-hint">Press a line number to comment on it; drag or Shift-click for several lines.</p>
      {drafts.length > 0 && <div className="af-review-bar">
        <span>{drafts.length === 1 ? '1 unsent comment' : `${drafts.length} unsent comments`}</span>
        <button type="button" className="t-btn outline af-small" onClick={() => void send()} disabled={sending}>Send review ({drafts.length})</button>
      </div>}
      {error && <p role="alert" className="af-box-error">{error}</p>}
      {summary && <div className="af-summary"><BlockView block={summary} /></div>}
      {files.map((f) => <FileDiff key={f.path} file={f} reviewing={drafts.length > 0 || sending} threads={threads.filter((t) => t.anchor.file === f.path)} />)}
      {orphans.length > 0 && <div className="af-gone"><h4 className="af-sub">On files no longer in the diff</h4>
        {orphans.map((t) => <ThreadView key={t.id} thread={t} label={`${t.anchor.file} · ${lineRange(t.anchor.lines)}`} outdated
          quote={<pre className="af-quote-code">{t.anchor.lines.map((l) => `${l.sign}${l.text}`).join('\n')}</pre>} />)}
      </div>}
    </div>
  );
}
