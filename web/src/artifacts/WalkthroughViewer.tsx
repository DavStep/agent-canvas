import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { artifactMediaUrl, type MediaArtifact, type CheckItem, type CommentThread, type CommentAnchor, type Region } from '../../../shared/artifacts.ts';
import { useClosing } from '../useClosing.ts';
import { useArtifactsApi } from './context.ts';
import { CommentBox, ThreadView } from './Comments.tsx';
import { ArtifactIcon } from './icons.tsx';
import { mediaMenu } from './mediaMenu.ts';
import { ZoomImage, RegionMark } from './ZoomImage.tsx';

export type MediaThread = CommentThread & { anchor: Extract<CommentAnchor, { kind: 'media' }> };
const clock = (t: number) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');

function Stage({ media, threads, check, index, total }: {
  media: MediaArtifact; threads: MediaThread[]; check?: CheckItem; index: number; total: number;
}) {
  const api = useArtifactsApi();
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [marking, setMarking] = useState(false);
  const [lit, setLit] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ region: Region | null; time?: number } | null>(null);
  const url = artifactMediaUrl(api.sessionId, media, 'full');
  const regions = threads.filter(t => t.anchor.region);
  const name = (t: MediaThread) => t.anchor.region ? 'Region ' + (regions.indexOf(t) + 1) : t.anchor.time === undefined ? 'The whole file' : 'At ' + clock(t.anchor.time);
  const draftLabel = draft?.region ? 'the marked region' : draft?.time !== undefined ? clock(draft.time) : media.name;
  const menu = (e: Parameters<typeof mediaMenu>[0]) => mediaMenu(e, api.sessionId, media, setError, video.current);
  return <section className="af-stage" data-testid="artifact-stage" data-media={media.id}>
    <div className="af-media-well" onContextMenu={menu} onKeyDown={menu}>
      {failed ? <p className="af-note" role="status">Preview unavailable for {media.name}.</p>
        : media.kind === 'image' ? <ZoomImage media={media} src={url} marking={marking} onFail={() => setFailed(true)}
          onRegion={region => { setDraft({ region }); setMarking(false); }}
          marks={<>{regions.filter(t => !t.resolved || t.id === lit).map(t => <RegionMark key={t.id} region={t.anchor.region!} n={regions.indexOf(t) + 1} lit={lit === t.id} />)}
            {draft?.region && <RegionMark region={draft.region} />}</>} />
        : <video className="af-stage-video" ref={video} src={url} controls preload="metadata" aria-label={media.caption ?? media.name} onError={() => setFailed(true)} />}
    </div>
    <footer className="af-viewer-foot">
      <div className="af-description">
        <span className="af-index" aria-label={`Item ${index + 1} of ${total}`}>{index + 1} / {total}</span>
        <div aria-live="polite"><p>{media.caption || media.name}</p>
          {check && <small>{check.label} · {check.status}</small>}
        </div>
        <button type="button" className="t-btn outline" aria-haspopup="menu" onClick={menu}>File actions</button>
      </div>
      <div className="af-comment-tools">
        {!draft && <button type="button" className="t-btn ghost" onClick={() => {
          setMarking(false); video.current?.pause();
          setDraft(video.current ? { region: null, time: Math.floor(video.current.currentTime) } : { region: null });
        }}>{media.kind === 'video' ? 'Comment at this moment' : 'Comment'}</button>}
        {!draft && !failed && media.kind === 'image' && <button type="button" className="t-btn ghost" aria-pressed={marking}
          onClick={() => setMarking(!marking)}>{marking ? 'Cancel region' : 'Mark region'}</button>}
        {marking && <span className="af-hint" role="status">Drag over the part you want to discuss.</span>}
      </div>
      {error && <p className="af-note" role="alert">{error}</p>}
      {draft && <div className="af-draft"><CommentBox label={'Comment on ' + draftLabel} onCancel={() => setDraft(null)}
        onSubmit={async text => { await api.comment({ kind: 'media', media: media.id, name: media.name, ...draft }, text); setDraft(null); }} /></div>}
      {threads.map(t => <ThreadView key={t.id} thread={t} label={name(t)} onPoint={on => setLit(on ? t.id : null)} />)}
    </footer>
  </section>;
}

export function WalkthroughViewer({ media, index, threads, checks, opener, select, dismiss }: {
  media: MediaArtifact[]; index: number; threads: readonly MediaThread[]; checks: CheckItem[]; opener: HTMLButtonElement;
  select(id: string): void; dismiss(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { close, closing } = useClosing(dismiss);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => { el.close(); if (opener.isConnected) opener.focus({ preventScroll: true }); };
  }, [opener]);
  const item = media[index]!;
  // Replacing a zoom control or video can leave focus on the document body. Keep
  // the next arrow or Escape inside the modal even when the focused item unmounts.
  useLayoutEffect(() => {
    const el = dialog.current;
    if (el && !el.contains(document.activeElement)) el.querySelector<HTMLButtonElement>('[aria-label="Close media viewer"]')?.focus();
  }, [item.id]);
  const step = (by: number) => select(media[(index + by + media.length) % media.length]!.id);
  const [origin] = useState(() => {
    const rect = opener.getBoundingClientRect();
    return { '--af-from-x': rect.left + rect.width / 2 - window.innerWidth / 2 + 'px',
      '--af-from-y': rect.top + rect.height / 2 - window.innerHeight / 2 + 'px',
      '--af-from-scale': Math.min(1, rect.width / Math.min(window.innerWidth - 48, 1300)) } as CSSProperties;
  });
  return <dialog className={'af-viewer' + (closing ? ' is-closing' : '')} aria-label="Walkthrough media viewer" ref={dialog} style={origin}
    onCancel={e => { e.preventDefault(); close(); }} onClick={e => {
      if (e.target === e.currentTarget) {
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
      }
    }} onKeyDown={e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if ((e.target as HTMLElement).closest('textarea,input,[contenteditable=true]') || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1); }
    }}>
    <header className="af-viewer-head"><strong title={item.name}>{item.name}</strong>
      {media.length > 1 && <>
        <button aria-label="Previous item" onClick={() => step(-1)}><ArtifactIcon name="back" /></button>
        <button aria-label="Next item" onClick={() => step(1)}><span className="af-forward"><ArtifactIcon name="back" /></span></button>
      </>}
      <button aria-label="Close media viewer" autoFocus onClick={close}><ArtifactIcon name="close" /></button>
    </header>
    <Stage key={item.id + ':' + item.at} media={item} index={index} total={media.length}
      threads={threads.filter(t => t.anchor.media === item.id)} check={checks.find(c => c.label === item.check)} />
  </dialog>;
}
