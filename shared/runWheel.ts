// Only the trusted Run preload and its embedding board exchange these messages.
export const RUN_WHEEL_ARM = 'run:board-wheel';
export const RUN_WHEEL_DELTA = 'run:board-wheel-delta';

export interface RunWheelDelta { id: number; dx: number; dy: number; mode: number; shift: boolean }

/** A board pan may move a guest under the stationary pointer. Only continue that
 * wheel burst. A press, a moved pointer, or a modified wheel belongs to the game. */
export function guestBoardWheel(send: (delta: RunWheelDelta) => void, target: Window = window) {
  let gesture: number | null = null;
  // Register before the game can install a capturing listener that consumes the
  // wheel. The guest's ordinary inputs pass through whenever no board burst is active.
  target.addEventListener('wheel', e => {
    if (!e.isTrusted || gesture === null) return;
    if (e.ctrlKey || e.metaKey) { gesture = null; return; }
    e.preventDefault();
    e.stopImmediatePropagation();
    send({ id: gesture, dx: e.deltaX, dy: e.deltaY, mode: e.deltaMode, shift: e.shiftKey });
  }, { capture: true, passive: false });
  target.addEventListener('pointerdown', e => { if (e.isTrusted) gesture = null; }, true);
  target.addEventListener('pointermove', e => {
    if (gesture !== null && e.isTrusted && (e.movementX || e.movementY)) gesture = null;
  }, true);
  return (id: number | null) => { gesture = id; };
}
