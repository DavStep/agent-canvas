// A scope change moves one camera. Visible zones go first, distant overview
// zones return in small batches rather than measuring every card in one paint.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { ZoneGroup } from '../components/JumpBox.tsx';
import { GLIDE_MS } from './usePanZoom.ts';
import { EXIT_MS, instant } from '../useClosing.ts';

type Paint = { scope: string | null; leaving: Set<string>; arriving: Set<string>; deferred: Set<string>; restoreAt: number };
const emptyPaint = (scope: string | null): Paint => ({ scope, leaving: new Set(), arriving: new Set(), deferred: new Set(), restoreAt: 0 });

export function useScopePaint(scope: string | null, groups: ZoneGroup[], mounted: Map<string, HTMLElement>,
  board: RefObject<HTMLElement | null>, requested: boolean) {
  const [paint, setPaint] = useState(() => emptyPaint(scope));
  const overviewVisible = useRef<Set<string> | null>(null);
  if (paint.scope !== scope) {
    const next = emptyPaint(scope);
    const animate = !instant() && document.visibilityState === 'visible';
    const stageReturn = animate && !scope && !requested && typeof IntersectionObserver === 'function';
    if (!paint.scope && scope) {
      overviewVisible.current = new Set([...mounted].filter(([, el]) => !el.hasAttribute('data-offscreen')).map(([id]) => id));
    }
    for (const { zone: { id } } of groups) {
      if (mounted.has(id)) {
        if (animate && scope && id !== scope) next.leaving.add(id);
      } else if (!scope || id === scope) {
        next.arriving.add(id);
        if (stageReturn && overviewVisible.current && !overviewVisible.current.has(id)) next.deferred.add(id);
      }
    }
    next.restoreAt = performance.now() + GLIDE_MS;
    setPaint(next);
  } else if (requested && paint.deferred.size) {
    // Fit, search and board-item requests may need geometry outside the current viewport.
    setPaint({ ...paint, deferred: new Set() });
  }

  useLayoutEffect(() => {
    if (paint.leaving.size) {
      const timer = setTimeout(() => setPaint(p => p === paint ? { ...p, leaving: new Set() } : p), EXIT_MS);
      return () => clearTimeout(timer);
    }
    if (paint.deferred.size) {
      const reveal = (ids: string[]) => setPaint(p => {
        if (p !== paint || !ids.some(id => p.deferred.has(id))) return p;
        const deferred = new Set(p.deferred);
        for (const id of ids) deferred.delete(id);
        return { ...p, deferred };
      });
      // Panning into a distant zone during the trip takes priority over background restores.
      const observer = new IntersectionObserver(entries => {
        reveal(entries.filter(e => e.isIntersecting).map(e => (e.target as HTMLElement).dataset.zonePlaceholder!));
      }, { rootMargin: '96px' });
      for (const el of board.current?.querySelectorAll('[data-zone-placeholder]') ?? []) observer.observe(el);
      const timer = setTimeout(() => reveal([...paint.deferred].slice(0, 2)),
        Math.max(16, paint.restoreAt - performance.now()));
      return () => { observer.disconnect(); clearTimeout(timer); };
    }
  }, [paint, board]);
  return paint;
}
