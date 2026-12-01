import type { KeyboardEvent, MouseEvent } from 'react';
import type { MediaArtifact } from '../../../shared/artifacts.ts';
import { artifactsBridge } from './store.ts';

export function mediaMenu(event: MouseEvent | KeyboardEvent, session: string, media: MediaArtifact,
  onError: (error: string) => void, video?: HTMLVideoElement | null) {
  if ('key' in event && !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
  event.preventDefault();
  event.stopPropagation();
  const rect = event.currentTarget.getBoundingClientRect();
  const pointer = 'clientX' in event && (event.detail > 0 || event.type === 'contextmenu');
  const point = pointer ? { x: event.clientX, y: event.clientY } : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  const player = video && video.readyState >= 2 ? video.getBoundingClientRect() : null;
  const frame = player ? { x: player.left + player.width / 2, y: player.top + player.height / 2 } : undefined;
  void artifactsBridge()?.menu(session, media.id, point, frame).catch(e => onError(String(e.message ?? e)));
}
