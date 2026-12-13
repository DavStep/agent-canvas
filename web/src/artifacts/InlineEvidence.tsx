import { createContext, useContext, useEffect, useRef } from 'react';
import type { ArtifactCounts, CheckItem, SessionArtifacts } from '../../../shared/artifacts.ts';
import { mediaLink, mediaLinkPattern } from '../../../shared/chatMedia.ts';
import { HiddenMedia, MediaPreview } from '../chat/ChatMedia.tsx';
import { Markdown } from '../chat/Markdown.tsx';
import { DiffTab } from './DiffTab.tsx';
import { MediaGallery, WalkthroughTab } from './WalkthroughTab.tsx';
import { takeRequest, type OpenRequest } from './store.ts';
import type { TableMedia } from './tableMedia.ts';
import { optionKey, type turnEvidence } from './turnEvidence.ts';

export const EvidenceContext = createContext<{
  data: SessionArtifacts | null; layout: ReturnType<typeof turnEvidence> | null;
  counts: ArtifactCounts | null; request: OpenRequest | null; filesOpen: boolean; setFilesOpen(open: boolean): void;
} | null>(null);

export function InlineEvidence({ turn }: { turn: string | null }) {
  const ctx = useContext(EvidenceContext);
  const group = ctx?.layout?.groups.get(turn);
  if (!ctx?.data || !group) return null;
  return <section className="inline-evidence" data-evidence-turn={turn ?? ''} tabIndex={-1}
    aria-label={turn ? 'Turn evidence' : 'Saved session evidence'}>
    {!turn && <h3>Saved session evidence</h3>}
    <HiddenMedia.Provider value={ctx.layout?.summaryMedia}>
    {ctx.layout?.previous.get(turn)?.map(r => <details key={r.itemId} className="inline-checks">
      <summary>{r.title}{r.version && ' · ' + r.version}</summary>
      {r.summary && <Markdown text={r.summary} />}
    </details>)}
    <WalkthroughTab walkthrough={group} artifacts={ctx.data} showOrphans={turn === null} />
    </HiddenMedia.Provider>
  </section>;
}

export function FileChanges() {
  const ctx = useContext(EvidenceContext);
  const open = ctx?.filesOpen ?? false;
  const summary = useRef<HTMLElement>(null);
  const req = ctx?.request;
  const counts = ctx?.counts;
  useEffect(() => {
    if (!req || req.tab !== 'diff' || !summary.current) return;
    ctx?.setFilesOpen(true);
    summary.current.focus({ preventScroll: true });
    summary.current.scrollIntoView({ block: 'center' });
    takeRequest(req);
  }, [req, counts]);
  if (!counts || (!counts.files && !counts.hasDiffComments)) return null;
  return <details className="inline-changes" open={open} onToggle={e => {
    ctx?.setFilesOpen(e.currentTarget.open);
  }}>
    <summary ref={summary}>{counts.files ? `${counts.files} ${counts.files === 1 ? 'file' : 'files'} changed` : 'File review'}</summary>
    {open && (ctx?.data && (ctx.data.files.length || !counts.files) ? <DiffTab files={ctx.data.files} /> : <p>Opening file changes…</p>)}
  </details>;
}

/** One original, one thumbnail. The active question owns its previews while the panel
    is open. Other steps, folded questions and past replies keep theirs in the thread. */
export function ItemPreviews({ item, active }: { item: string; active?: { request: string; question: string } }) {
  const ctx = useContext(EvidenceContext);
  const media = ctx?.layout?.previews.get(item)?.filter(m =>
    !m.option || active?.request !== item || active.question !== m.option.questionId);
  if (!media?.length || !ctx?.data) return null;
  return <div className="inline-evidence af-item-previews" tabIndex={-1} data-evidence-turn={ctx.layout?.turns.get(item)}>
    <MediaGallery media={media} checks={ctx.data.walkthrough?.checks ?? []} />
  </div>;
}

/** A separate button beside the radio. Never nest the viewer in the answer form. */
export function OptionPreviews({ request, question, label, description }: {
  request: string; question: string; label: string; description: string;
}) {
  const ctx = useContext(EvidenceContext);
  const images = ctx?.layout?.options.get(optionKey(request, question, label));
  const links = [...(label + '\n' + description).matchAll(mediaLinkPattern)].flatMap(m => mediaLink(m[2]!, m[1]!) ?? []);
  const raw = links.filter(link => !ctx?.layout?.inline.get(request)?.has(link.src));
  if (!images?.length && !raw.length) return null;
  return <div className="af-option-inspect">
    {images && ctx?.data && <MediaGallery media={images} checks={ctx.data.walkthrough?.checks ?? []} option />}
    {raw.map((media, i) => <MediaPreview key={i} media={media} />)}
  </div>;
}

/** The same saved original is shown in the card or in its corresponding table cell. */
export function tablePreview(tables: TableMedia, checks: CheckItem[]) {
  return (source: string, row: number, column?: number) => {
    const media = tables.get(source)?.get(row)?.filter(e => column === undefined || e.column === column).map(e => e.media);
    if (!media?.length) return null;
    return <div className="md-row-preview"><MediaGallery media={media} checks={checks} option /></div>;
  };
}
