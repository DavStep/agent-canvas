import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { artifactMediaUrl, type CheckItem, type MediaArtifact, type SessionArtifacts, type Walkthrough } from '../../../shared/artifacts.ts';
import { ThreadView } from './Comments.tsx';
import { useArtifactsApi } from './context.ts';
import { CommentableDoc } from './Docs.tsx';
import { evidenceGroups, type EvidenceGroups } from './evidence.ts';
import { ArtifactIcon } from './icons.tsx';
import { WalkthroughViewer, type MediaThread } from './WalkthroughViewer.tsx';
import { mediaMenu } from './mediaMenu.ts';

function Tile({ media, comments, open, option }: { media: MediaArtifact; comments: number; option?: boolean; open(button: HTMLButtonElement): void }) {
  const { sessionId } = useArtifactsApi();
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const label = media.caption || media.name;
  const menu = (e: Parameters<typeof mediaMenu>[0]) => mediaMenu(e, sessionId, media, setError);
  return <li className={media.compact ? 'is-compact' : undefined}>
    <button type="button" title={label} aria-label={(option ? 'Inspect ' : 'Open ') + label} aria-haspopup="dialog" onClick={e => open(e.currentTarget)} onContextMenu={menu} onKeyDown={menu}>
      <span className="af-thumb">
        {!failed && <img src={artifactMediaUrl(sessionId, media, 'thumb')} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />}
        {/* A recording whose poster could not be made (no decoder for it) still plays in the viewer. */}
        {failed && <span>{media.kind === 'video' ? 'Recording' : 'Preview unavailable'}</span>}
        {media.kind === 'video' && <span className="af-play" aria-label="Recording">▶</span>}
        {comments > 0 && <span className="af-badge" aria-label={comments + ' open comments'}><ArtifactIcon name="comment" size={12} /> {comments}</span>}
      </span>
      {!option && <span className="af-caption">{label}</span>}
    </button>
    {error && <span role="alert">{error}</span>}
  </li>;
}

function MoreEvidence({ label, items, children }: { label: string; items: MediaArtifact[]; children: React.ReactNode }) {
  const [expanded, setExpanded] = useState(items.length <= 4 && label !== 'More listed evidence');
  return <details data-testid="artifact-more" open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>{label} <span>{items.length}</span></summary>{expanded && children}
  </details>;
}

export function WalkthroughTab({ walkthrough: w, artifacts, showOrphans = true }: { walkthrough: Walkthrough; artifacts: SessionArtifacts; showOrphans?: boolean }) {
  const api = useArtifactsApi();
  const kept = useMemo(() => w.media.flatMap((id) => artifacts.media.find((m) => m.id === id) ?? []), [w.media, artifacts.media]);
  // Listed media first, then what was only found, tiny and blank images last (evidence.ts). The
  // viewer steps through them in the order they are drawn.
  const groups = useMemo(() => evidenceGroups(kept), [kept]);
  const media = useMemo(() => [...groups.primary, ...groups.other], [groups]);
  const summaryThreads = api.threads.some(t => t.anchor.kind === 'text' && t.anchor.where === 'walkthrough');
  const threads = api.threads.filter((t): t is MediaThread => t.anchor.kind === 'media');
  const failures = w.checks.filter(c => c.status === 'fail').length;
  // Comments on a file that is no longer kept are still shown.
  const orphans = threads.filter((t) => !artifacts.media.some((m) => m.id === t.anchor.media));
  return (
    <div className="af-walk" data-testid="artifact-walkthrough">
      {w.title && <h4 className="af-inline-title">{w.title}</h4>}
      {w.version && <span className="af-hint">Version {w.version}</span>}
      {w.issues && <p className="af-note" role="status">{w.issues}</p>}
      {(w.summary || (showOrphans && summaryThreads && !artifacts.walkthrough?.summary)) && <CommentableDoc where="walkthrough" markdown={w.summary ?? ''} />}
      {media.length > 0 && <section className="af-evidence" aria-label="Screenshots and recordings">
        <MediaGallery media={media} groups={groups} checks={[...w.checks, ...artifacts.walkthrough?.checks ?? []]} />
      </section>}
      {w.checks.length > 0 && <details className="inline-checks" data-testid="artifact-checks">
        <summary>{w.checks.length} {w.checks.length === 1 ? 'check' : 'checks'} · {failures ? failures + ' failed' : w.checks.every(c => c.status === 'pass') ? 'all passed' : w.checks.filter(c => c.status === 'skip').length + ' skipped'}</summary>
        <ul>{w.checks.map((c,i) => <li key={i}><b>{c.status === 'pass' ? 'Passed' : c.status === 'fail' ? 'Failed' : 'Skipped'}</b> {c.label}{c.detail && ' · ' + c.detail}</li>)}</ul>
      </details>}
      {showOrphans && orphans.length > 0 && <div className="af-gone"><h4 className="af-sub">On files no longer kept</h4>
        {orphans.map((t) => <ThreadView key={t.id} thread={t} label={t.anchor.name} outdated />)}
      </div>}
    </div>
  );
}

/** Explicit previews stay visible. Only the walkthrough folds extra evidence.
    Portal the dialog so its controls never submit a surrounding answer form. */
export function MediaGallery({ media, checks, groups, option }: {
  media: MediaArtifact[]; checks: CheckItem[]; groups?: EvidenceGroups; option?: boolean;
}) {
  const api = useArtifactsApi();
  const threads = useMemo(() => api.threads.filter((t): t is MediaThread => t.anchor.kind === 'media'), [api.threads]);
  const [viewer, setViewer] = useState<{ id: string; opener: HTMLButtonElement } | null>(null);
  const index = media.findIndex(m => m.id === viewer?.id);
  const grid = (items: MediaArtifact[]) => <ul className="af-gallery" data-testid="artifact-gallery">{items.map(m =>
    <Tile key={m.id + ':' + m.at} media={m} option={option} comments={threads.filter(t => !t.resolved && t.anchor.media === m.id).length}
      open={opener => setViewer({ id: m.id, opener })} />)}</ul>;
  return <>
    {groups ? <>
      {groups.primary.length > 0 && grid(groups.primary.slice(0, 4))}
      {groups.primary.length > 4 && <MoreEvidence label="More listed evidence" items={groups.primary.slice(4)}>{grid(groups.primary.slice(4))}</MoreEvidence>}
      {groups.other.length > 0 && <MoreEvidence label={groups.otherLabel} items={groups.other}>{grid(groups.other)}</MoreEvidence>}
    </> : grid(media)}
    {viewer && index >= 0 && createPortal(<WalkthroughViewer media={media} index={index} opener={viewer.opener} checks={checks} threads={threads}
      select={id => setViewer({ ...viewer, id })} dismiss={() => setViewer(null)} />, document.body)}
  </>;
}
