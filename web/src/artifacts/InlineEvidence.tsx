import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { artifactMediaUrl, type ArtifactCounts, type SessionArtifacts } from '../../../shared/artifacts.ts';
import { HiddenMedia } from '../chat/ChatMedia.tsx';
import { Markdown } from '../chat/Markdown.tsx';
import { DiffTab } from './DiffTab.tsx';
import { WalkthroughTab } from './WalkthroughTab.tsx';
import { takeRequest, type OpenRequest } from './store.ts';
import { optionKey, type turnEvidence } from './turnEvidence.ts';
import { mediaMenu } from './mediaMenu.ts';
import { WalkthroughViewer, type MediaThread } from './WalkthroughViewer.tsx';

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

/** The radio/checkbox that owns this preview handles selection and submission. */
export function OptionImages({ request, question, label }: { request: string; question: string; label: string }) {
  const ctx = useContext(EvidenceContext);
  const [error, setError] = useState('');
  const images = ctx?.layout?.options.get(optionKey(request, question, label));
  if (!ctx?.data || !images) return null;
  return <span className="af-option-images">{images.map(m =>
    <img key={m.id} onContextMenu={e => mediaMenu(e, ctx.data!.sessionId, m, setError)} src={artifactMediaUrl(ctx.data!.sessionId, m, 'thumb')} alt={m.caption === label ? '' : m.caption ?? ''} loading="lazy" />)}{error && <span role="alert">{error}</span>}</span>;
}

export function InspectOption({ request, question, label }: { request: string; question: string; label: string }) {
  const ctx = useContext(EvidenceContext);
  const [viewer, setViewer] = useState<{ index: number; opener: HTMLButtonElement } | null>(null);
  const media = ctx?.layout?.options.get(optionKey(request, question, label));
  if (!media?.length || !ctx?.data) return null;
  return <><button type="button" className="af-option-inspect" onClick={e => setViewer({ index: 0, opener: e.currentTarget })}>Inspect {label}</button>
    {viewer && media[viewer.index] && <WalkthroughViewer media={media} index={viewer.index} opener={viewer.opener}
      checks={ctx.data.walkthrough?.checks ?? []} threads={ctx.data.comments.filter((t): t is MediaThread => t.anchor.kind === 'media')}
      select={id => setViewer({ ...viewer, index: media.findIndex(m => m.id === id) })} dismiss={() => setViewer(null)} />}</>;
}
