import { useLayoutEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { PreviewCommand, PreviewState } from '../../../shared/bridge.ts';

const sameState = (a: PreviewState, b: PreviewState): boolean =>
  a.url === b.url && a.canGoBack === b.canGoBack && a.loading === b.loading && a.error === b.error;

export function usePreviewPlacement(frame: RefObject<HTMLDivElement | null>, covered: boolean,
  command: (cmd: Extract<PreviewCommand, { kind: 'show' }>) => Promise<PreviewState>, setState: Dispatch<SetStateAction<PreviewState>>) {
  // The native view sits over the frame while this tab is shown and nothing covers it.
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const hide = () => { command({ kind: 'show', bounds: null }).catch(() => {}); };
    if (covered) { hide(); return; }
    // Inside the frame's border, so the border and its rounded corners stay drawn by the page.
    const shell = el.closest<HTMLElement>('.preview-window');
    const workspace = el.closest<HTMLElement>('.workspace');
    // What the page is seen through: the canvas for a tile on it, the area beside the chat for a
    // dock (which slides out from under the chat's edge, its rest clipped).
    const port = workspace ?? el.closest<HTMLElement>('.canvas-area');
    const nav = port?.closest('.board-shell')?.querySelector('.board-navigation');
    const zone = el.closest<HTMLElement>('.zone');
    const board = zone?.closest<HTMLElement>('.board');
    const place = () => {
      // A card or another zone dragged over the page would pass under it; the tile's own zone in
      // the hand carries the page along.
      if (board?.classList.contains('is-dragging') && !zone?.classList.contains('is-moving')) { hide(); return; }
      if (board?.inert || el.checkVisibility?.({ visibilityProperty: true }) === false) { hide(); return; }
      const r = el.getBoundingClientRect();
      const zoom = workspace && el.offsetWidth ? r.width / el.offsetWidth : 1;
      if (!r.width || !r.height || !zoom) { hide(); return; }
      const bounds = { x: r.left + el.clientLeft * zoom, y: r.top + el.clientTop * zoom, width: el.clientWidth * zoom, height: el.clientHeight * zoom };
      const edge = port?.getBoundingClientRect();
      const x = Math.max(bounds.x, edge ? edge.left + port!.clientLeft : bounds.x, nav?.getBoundingClientRect().right ?? 0);
      const y = Math.max(bounds.y, edge ? edge.top + port!.clientTop : bounds.y);
      const width = Math.min(bounds.x + bounds.width, edge ? edge.left + port!.clientLeft + port!.clientWidth : Infinity) - x;
      const height = Math.min(bounds.y + bounds.height, edge ? edge.top + port!.clientTop + port!.clientHeight : Infinity) - y;
      if (width <= 0 || height <= 0) { hide(); return; }
      // Sent every frame while the tile moves: only a changed state renders the tab.
      command({ kind: 'show', bounds, clip: { x, y, width, height }, zoom }).then(next => setState(prev => sameState(prev, next) ? prev : next), () => {});
    };
    place();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    watch?.observe(el);
    if (port) watch?.observe(port);
    if (nav) watch?.observe(nav);
    // A dock can move without resizing its page when the explorer, sidebar or chat changes width.
    if (port && !workspace) {
      const board = port.querySelector('.workspace');
      if (board) watch?.observe(board);
    }
    if (zone) watch?.observe(zone);
    // A zone's translate/entrance, or a dock opening and closing beside the chat, moves the frame
    // without resizing it. Follow only while that zone or the dock is moving, and leave the
    // renderer idle once it settles.
    let frameId = 0;
    const running = (target: HTMLElement | null | undefined) => target?.getAnimations?.().some(a => a.playState === 'running') ?? false;
    const slot = el.closest<HTMLElement>('.board-tile');
    const trackZone = () => {
      cancelAnimationFrame(frameId);
      place();
      if (running(zone) || running(shell) || running(slot)) frameId = requestAnimationFrame(trackZone);
    };
    const shellMoves = (event: Event) => { if (event.target === shell) trackZone(); };
    if (running(shell)) frameId = requestAnimationFrame(trackZone);
    const moves = zone ? new MutationObserver(trackZone) : null;
    if (zone) moves?.observe(zone, { attributes: true, attributeFilter: ['style', 'class'] });
    // A pan or zoom changes only the board transform. Read after the DOM write, regardless
    // of the order in which the board and the preview subscribed to the camera.
    if (board) moves?.observe(board, { attributes: true, attributeFilter: ['style', 'class'] });
    if (slot) moves?.observe(slot, { attributes: true, attributeFilter: ['style'] });
    zone?.addEventListener('transitionrun', trackZone);
    zone?.addEventListener('animationstart', trackZone);
    shell?.addEventListener('preview-layout', place);
    shell?.addEventListener('transitionrun', shellMoves);
    shell?.addEventListener('transitionend', shellMoves);
    const panel = el.closest('.chat-screen');
    panel?.addEventListener('animationend', placed);
    function placed(event: Event) { if (event.target === panel) place(); }
    window.addEventListener('resize', place);
    return () => {
      watch?.disconnect();
      moves?.disconnect();
      cancelAnimationFrame(frameId);
      zone?.removeEventListener('transitionrun', trackZone);
      zone?.removeEventListener('animationstart', trackZone);
      shell?.removeEventListener('preview-layout', place);
      shell?.removeEventListener('transitionrun', shellMoves);
      shell?.removeEventListener('transitionend', shellMoves);
      panel?.removeEventListener('animationend', placed);
      window.removeEventListener('resize', place);
      hide();
    };
  }, [covered, command]);
}
