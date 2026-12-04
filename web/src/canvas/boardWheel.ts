const gestures = new WeakMap<Element, number>();
const CHANGED = 'board-wheel-gesture';
let serial = 0;

export function hasBoardWheel(workspace: Element) { return gestures.has(workspace); }

export function startBoardWheel(workspace: HTMLElement) {
  if (gestures.has(workspace)) return;
  gestures.set(workspace, ++serial);
  workspace.dispatchEvent(new Event(CHANGED));
}

export function endBoardWheel(workspace: Element | null) {
  if (workspace && gestures.delete(workspace)) workspace.dispatchEvent(new Event(CHANGED));
}

export function watchBoardWheel(slot: HTMLElement, changed: (gesture: number | null) => void) {
  const workspace = slot.closest('.board')?.closest<HTMLElement>('.workspace');
  if (!workspace) return;
  const update = () => changed(gestures.get(workspace) ?? null);
  workspace.addEventListener(CHANGED, update);
  update();
  return () => { workspace.removeEventListener(CHANGED, update); changed(null); };
}
