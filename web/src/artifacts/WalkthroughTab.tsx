// The end-of-task summary: what the session says it did, the version it installed, how its checks
// went, and its screenshots and recordings. A screenshot can be commented on as a whole or on a
// region (drag a box over it); a recording at the moment it is paused on. Thumbnails load lazily
// and only one file is open at full size at a time.
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { artifactMediaUrl, regionOf, type CommentAnchor, type CommentThread, type MediaArtifact, type Region, type SessionArtifacts, type Walkthrough } from '../../../shared/artifacts.ts';
import { BlockView } from '../agui/Widget.tsx';
import { checksBlock, walkthroughStats } from './blocks.ts';
import { CommentBox, ThreadView } from './Comments.tsx';
import { useArtifactsApi } from './context.ts';
import { CommentableDoc } from './Docs.tsx';
import { ArtifactIcon } from './icons.tsx';
import { artifactsBridge } from './store.ts';

type MediaAnchor = Extract<CommentAnchor, { kind: 'media' }>;
type MediaThread = CommentThread & { anchor: MediaAnchor };

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const box = (r: Region) => ({ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });

/** What a thread on a file is about, in a few words. */
function mediaLabel(t: MediaThread, n: number): string {
  if (t.anchor.region) return `Region ${n}`;
  if (t.anchor.time !== undefined) return `At ${clock(t.anchor.time)}`;
  return 'The whole file';
}

function Stage({ media, threads }: { media: MediaArtifact; threads: readonly MediaThread[] }) {
  const api = useArtifactsApi();
  const video = useRef<HTMLVideoElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const [drawing, setDrawing] = useState<Region | null>(null);
  const [draft, setDraft] = useState<{ region: Region | null; time?: number } | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // Another file: nothing half-marked carries over.
  useEffect(() => { setDraft(null); setDrawing(null); setFailed(false); }, [media.id]);

  const at = (e: PointerEvent): { x: number; y: number } => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) / Math.max(1, r.width), y: (e.clientY - r.top) / Math.max(1, r.height) };
  };
  const onDown = (e: PointerEvent<HTMLImageElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
    from.current = at(e);
    setDrawing(null);
  };
  const onMove = (e: PointerEvent<HTMLImageElement>) => { if (from.current) setDrawing(regionOf(from.current, at(e), 0.004)); };
  const onUp = (e: PointerEvent<HTMLImageElement>) => {
    if (!from.current) return;
    const region = regionOf(from.current, at(e));
    from.current = null;
    setDrawing(null);
    // A click is not a region: it leaves things as they were.
    if (region) setDraft({ region });
  };

  const regions = threads.filter((t) => t.anchor.region);
  const number = (t: MediaThread): number => regions.indexOf(t) + 1;
  const label = draft?.region ? 'the marked region' : draft?.time !== undefined ? `${clock(draft.time)} of the recording` : `the whole ${media.kind === 'video' ? 'recording' : 'screenshot'}`;

  return (
    <div className="af-stage" data-testid="artifact-stage" data-media={media.id}>
      {media.kind === 'image' ? (
        <div className="af-stage-frame">
          {failed
            ? <p className="af-note">This screenshot could not be shown. Its file may have been removed.</p>
            : <img data-testid="region-surface" data-chat-media={media.name} tabIndex={0} src={artifactMediaUrl(api.sessionId, media, 'full')} alt={media.caption ?? media.name} draggable={false} decoding="async" onError={() => setFailed(true)}
                onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { from.current = null; setDrawing(null); }}
                {...(media.width && media.height ? { width: media.width, height: media.height } : {})} />}
          {!failed && <div className="af-stage-draw" aria-hidden="true">
            {regions.filter((t) => !t.resolved || t.id === lit).map((t) => (
              <span key={t.id} className={`af-region${t.id === lit ? ' is-lit' : ''}${t.resolved ? ' is-resolved' : ''}`} style={box(t.anchor.region!)} data-testid="region-mark"><b>{number(t)}</b></span>
            ))}
            {(drawing ?? draft?.region) && <span className="af-region is-draft" style={box((drawing ?? draft!.region)!)} />}
          </div>}
        </div>
      ) : (
        <video data-chat-media={media.name} ref={video} className="af-stage-video" src={artifactMediaUrl(api.sessionId, media, 'full')} controls preload="metadata" />
      )}
      {media.caption && <p className="af-stage-caption">{media.caption}</p>}
      <div className="af-stage-meta">
        <span className="af-stage-name" title={media.from === 'saved' ? media.name : `Copied from ${media.from}`}>{media.name}</span>
        <button type="button" className="af-link" onClick={() => { artifactsBridge()?.reveal(api.sessionId, media.id).catch(() => {}); }}>Show in Finder</button>
        {!draft && (media.kind === 'image'
          ? <button type="button" className="t-btn outline af-small" onClick={() => setDraft({ region: null })}>Comment</button>
          : <button type="button" className="t-btn outline af-small" onClick={() => { video.current?.pause(); setDraft({ region: null, time: Math.floor(video.current?.currentTime ?? 0) }); }}>Comment at this moment</button>)}
      </div>
      {media.kind === 'image' && !draft && threads.length === 0 && <p className="af-hint">Drag a box over the screenshot to comment on that region.</p>}
      {draft && (
        <div className="af-draft">
          <CommentBox label={`Comment on ${label} of ${media.name}`} placeholder={`Comment on ${label}…`} onCancel={() => setDraft(null)}
            onSubmit={async (said) => {
              await api.comment({ kind: 'media', media: media.id, name: media.name, region: draft.region, ...(draft.time !== undefined ? { time: draft.time } : {}) }, said);
              setDraft(null);
            }} />
        </div>
      )}
      {threads.map((t) => <ThreadView key={t.id} thread={t} label={mediaLabel(t, number(t))} onPoint={(on) => setLit((cur) => (on ? t.id : cur === t.id ? null : cur))} />)}
    </div>
  );
}

export function WalkthroughTab({ walkthrough: w, artifacts }: { walkthrough: Walkthrough; artifacts: SessionArtifacts }) {
  const api = useArtifactsApi();
  const media = useMemo(() => w.media.flatMap((id) => artifacts.media.find((m) => m.id === id) ?? []), [w.media, artifacts.media]);
  const threads = useMemo(() => api.threads.filter((t): t is MediaThread => t.anchor.kind === 'media'), [api.threads]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = media.find((m) => m.id === activeId) ?? media[0] ?? null;
  const stats = walkthroughStats(w, artifacts);
  const checks = checksBlock(w.checks);
  const open = (id: string): number => threads.filter((t) => t.anchor.media === id && !t.resolved).length;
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
        {active && <Stage media={active} threads={threads.filter((t) => t.anchor.media === active.id)} />}
        {media.length > 1 && <ul className="af-gallery" data-testid="artifact-gallery">
          {media.map((m) => (
            <li key={m.id}>
              <button type="button" aria-pressed={m.id === active?.id} title={m.caption ?? m.name} onClick={() => setActiveId(m.id)}>
                {m.kind === 'image'
                  ? <img src={artifactMediaUrl(api.sessionId, m, 'thumb')} alt={m.caption ?? m.name} loading="lazy" decoding="async" draggable={false} />
                  : <span className="af-clip"><ArtifactIcon name="walkthrough" size={18} />{m.name}</span>}
                {open(m.id) > 0 && <span className="af-badge" aria-label={`${open(m.id)} open comments`}><ArtifactIcon name="comment" size={10} />{open(m.id)}</span>}
              </button>
              {m.caption && <span className="agui-caption">{m.caption}</span>}
            </li>
          ))}
        </ul>}
      </section>}
      {orphans.length > 0 && <div className="af-gone"><h4 className="af-sub">On files no longer kept</h4>
        {orphans.map((t) => <ThreadView key={t.id} thread={t} label={t.anchor.name} outdated />)}
      </div>}
    </div>
  );
}
