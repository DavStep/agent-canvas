import { useMemo, useState } from 'react';
import { artifactMediaUrl, type MediaArtifact, type SessionArtifacts, type Walkthrough } from '../../../shared/artifacts.ts';
import { BlockView } from '../agui/Widget.tsx';
import { checksBlock, walkthroughStats } from './blocks.ts';
import { ThreadView } from './Comments.tsx';
import { useArtifactsApi } from './context.ts';
import { CommentableDoc } from './Docs.tsx';
import { evidenceGroups } from './evidence.ts';
import { ArtifactIcon } from './icons.tsx';
import { WalkthroughViewer, type MediaThread } from './WalkthroughViewer.tsx';
import { mediaMenu } from './mediaMenu.ts';

function Tile({ media, comments, open }: { media: MediaArtifact; comments: number; open(button: HTMLButtonElement): void }) {
  const { sessionId } = useArtifactsApi();
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const label = media.caption || media.name;
  const menu = (e: Parameters<typeof mediaMenu>[0]) => mediaMenu(e, sessionId, media, setError);
  return <li className={media.compact ? 'is-compact' : undefined}>
    <button type="button" title={label} aria-label={'Open ' + label} aria-haspopup="dialog" onClick={e => open(e.currentTarget)} onContextMenu={menu} onKeyDown={menu}>
      <span className="af-thumb">
        {!failed && <img src={artifactMediaUrl(sessionId, media, 'thumb')} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />}
        {/* A recording whose poster could not be made (no decoder for it) still plays in the viewer. */}
        {failed && <span>{media.kind === 'video' ? 'Recording' : 'Preview unavailable'}</span>}
        {media.kind === 'video' && <span className="af-play" aria-label="Recording">▶</span>}
        {comments > 0 && <span className="af-badge" aria-label={comments + ' open comments'}><ArtifactIcon name="comment" size={12} /> {comments}</span>}
      </span>
      <span className="af-caption">{label}</span>
    </button>
    {error && <span role="alert">{error}</span>}
  </li>;
}

function MoreEvidence({ label, items, children }: { label: string; items: MediaArtifact[]; children: React.ReactNode }) {
  const [expanded, setExpanded] = useState(items.length <= 4);
  return <details data-testid="artifact-more" open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>{label} <span>{items.length}</span></summary>{expanded && children}
  </details>;
}

export function WalkthroughTab({ walkthrough: w, artifacts }: { walkthrough: Walkthrough; artifacts: SessionArtifacts }) {
  const api = useArtifactsApi();
  const kept = useMemo(() => w.media.flatMap((id) => artifacts.media.find((m) => m.id === id) ?? []), [w.media, artifacts.media]);
  // Listed media first, then what was only found, tiny and blank images last (evidence.ts). The
  // viewer steps through them in the order they are drawn.
  const { primary, other, otherLabel } = useMemo(() => evidenceGroups(kept), [kept]);
  const media = useMemo(() => [...primary, ...other], [primary, other]);
  const threads = useMemo(() => api.threads.filter((t): t is MediaThread => t.anchor.kind === 'media'), [api.threads]);
  const [viewer, setViewer] = useState<{ id: string; opener: HTMLButtonElement } | null>(null);
  const index = media.findIndex(m => m.id === viewer?.id);
  const grid = (items: MediaArtifact[]) => <ul className="af-gallery" data-testid="artifact-gallery">{items.map(m =>
    <Tile key={m.id + ':' + m.at} media={m} comments={threads.filter(t => !t.resolved && t.anchor.media === m.id).length}
      open={opener => setViewer({ id: m.id, opener })} />)}</ul>;
  const stats = walkthroughStats(w, artifacts);
  const checks = checksBlock(w.checks);
  // Comments on a file that is no longer kept are still shown.
  const orphans = threads.filter((t) => !media.some((m) => m.id === t.anchor.media));
  return (
    <div className="af-walk" data-testid="artifact-walkthrough">
      <header className="af-walk-top">
        <h2>{w.title}</h2>
        <p className="af-hint">{w.source === 'manifest' ? "The session's own walkthrough." : 'Put together from what the session ran and saved; it wrote no walkthrough of its own.'}</p>
        {w.issues && <p className="af-note" role="status">Its walkthrough.json could not be read ({w.issues}).</p>}
      </header>
      {stats && <BlockView block={stats} />}
      {checks && <div className="af-checks" data-testid="artifact-checks"><BlockView block={checks} /></div>}
      {w.summary && <CommentableDoc where="walkthrough" markdown={w.summary} />}
      {media.length > 0 && <section className="af-evidence" aria-label="Screenshots and recordings">
        <h4 className="af-sub">Evidence</h4>
        {primary.length > 0 && grid(primary)}
        {other.length > 0 && <MoreEvidence label={otherLabel} items={other}>{grid(other)}</MoreEvidence>}
        {viewer && index >= 0 && <WalkthroughViewer media={media} index={index} opener={viewer.opener} checks={w.checks} threads={threads}
          select={id => setViewer({ ...viewer, id })} dismiss={() => setViewer(null)} />}
      </section>}
      {orphans.length > 0 && <div className="af-gone"><h4 className="af-sub">On files no longer kept</h4>
        {orphans.map((t) => <ThreadView key={t.id} thread={t} label={t.anchor.name} outdated />)}
      </div>}
    </div>
  );
}
