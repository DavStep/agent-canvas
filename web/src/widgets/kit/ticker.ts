// One animation frame loop for every widget tween (docs/widget-kit.md, "Motion"). A subscriber
// gets each frame's time and answers whether it wants another. The loop runs only while someone
// is subscribed; when the window hides or the reader goes stale, every tween is told to finish
// (time Infinity), so nothing is left half way or keeps a loop alive.
type Frame = (now: number) => boolean;

const subs = new Set<Frame>();
let pending = false;

const still = (): boolean => typeof document !== 'undefined'
  && (document.hidden || document.querySelector('.app.is-stale') !== null);

function run(now: number): void {
  pending = false;
  const t = still() ? Infinity : now;
  for (const f of [...subs]) if (!f(t)) subs.delete(f);
  if (subs.size > 0) schedule();
}

function schedule(): void {
  if (pending) return;
  pending = true;
  requestAnimationFrame(run);
}

export function subscribe(f: Frame): () => void {
  subs.add(f);
  schedule();
  return () => { subs.delete(f); };
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    for (const f of [...subs]) f(Infinity);
    subs.clear();
  });
}
