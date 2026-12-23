import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { MediaViewer } from './images.tsx';

/** Electron denies HTML fullscreen. Use the chat viewer and keep the same
    decoder, native controls and audio track through both transitions. */
export function ChatVideo({ src, label, onError, tools, player }: {
  src: string; label: string; onError(): void; tools?: ReactNode; player?: RefObject<HTMLVideoElement | null>;
}) {
  const local = useRef<HTMLVideoElement>(null);
  const ref = player ?? local;
  const [expanded, setExpanded] = useState<HTMLVideoElement | null>(null);
  useLayoutEffect(() => {
    const video = ref.current!;
    // Switching chats can unmount the entire thread with its viewer open.
    return () => video.pause();
  }, [ref]);

  return <span className="chat-video-frame">
    <video ref={ref} data-chat-media="" className="chat-video" controls controlsList="nofullscreen" playsInline
      preload="metadata" src={src} aria-label={label} onError={onError} onPlay={e => {
        document.querySelectorAll<HTMLVideoElement>('video[data-chat-media]').forEach(other => {
          if (other !== e.currentTarget && !other.paused) other.pause();
        });
      }} />
    <button className="video-expand" type="button" aria-label="Expand video" aria-haspopup="dialog" title="Expand video"
      onClick={e => {
        e.currentTarget.focus({ preventScroll: true });
        setExpanded(ref.current);
      }}>
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 7V3h4m4 0h4v4m0 4v4h-4m-4 0H3v-4" />
      </svg>
    </button>
    {expanded && createPortal(<MediaViewer kind="video" label={label} tools={tools} onClose={() => {
      // React otherwise restores focus to the still-connected player after Escape.
      expanded.blur();
      setExpanded(null);
    }}>
      <VideoStage video={expanded} />
    </MediaViewer>, document.body)}
  </span>;
}

/** Leave the transcript's layout slot intact. Chromium's atomic move preserves
    media state, unlike removing and reinserting the element or changing src. */
function VideoStage({ video }: { video: HTMLVideoElement }) {
  const stage = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const slot = video.parentElement!;
    const { width, height } = slot.getBoundingClientRect();
    slot.style.width = width + 'px';
    slot.style.height = height + 'px';
    stage.current!.moveBefore(video, null);
    return () => {
      if (slot.isConnected) slot.moveBefore(video, slot.firstChild);
      slot.style.removeProperty('width');
      slot.style.removeProperty('height');
    };
  }, [video]);
  return <div className="video-stage" ref={stage} />;
}
