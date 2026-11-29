// What the page keeps of every session's artifacts: its counts, and nothing else. Main pushes the
// counts (window.canvasArtifacts.onCounts); a plan, a diff, thumbnails and comment threads are
// fetched only by the viewer of the chat that is open, and dropped when it closes
// (docs/memory-performance.md).
import { useSyncExternalStore } from 'react';
import type { ArtifactCounts, ArtifactsBridge, ArtifactTab } from '../../../shared/artifacts.ts';

declare global {
  interface Window { canvasArtifacts?: ArtifactsBridge }
}

export const artifactsBridge = (): ArtifactsBridge | undefined => (typeof window === 'undefined' ? undefined : window.canvasArtifacts);

// ── Counts ──────────────────────────────────────────────────────────────────────────────────

let counts: Record<string, ArtifactCounts> = {};
let started = false;
const listeners = new Set<() => void>();

/** A push names every session; only a session whose counts changed gets a new object, so only its
    card draws again. */
export function mergeCounts(old: Record<string, ArtifactCounts>, next: Record<string, ArtifactCounts>): Record<string, ArtifactCounts> {
  const out: Record<string, ArtifactCounts> = {};
  let changed = Object.keys(old).length !== Object.keys(next).length;
  for (const [id, c] of Object.entries(next)) {
    const was = old[id];
    if (was && was.rev === c.rev && was.open === c.open) { out[id] = was; continue; }
    out[id] = c;
    changed = true;
  }
  return changed ? out : old;
}

function start(): void {
  if (started) return;
  started = true;
  artifactsBridge()?.onCounts((next) => {
    const merged = mergeCounts(counts, next);
    if (merged === counts) return;
    counts = merged;
    for (const cb of [...listeners]) cb();
  });
}

// Listening starts with the page, not with the first card, so the counts are here when cards first draw.
if (typeof window !== 'undefined') start();

function subscribe(cb: () => void): () => void {
  start();
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** A session's counts, or null when it has nothing kept. */
export function useArtifactCounts(sessionId: string): ArtifactCounts | null {
  return useSyncExternalStore(subscribe, () => counts[sessionId] ?? null, () => null);
}

// ── Opening the viewer ──────────────────────────────────────────────────────────────────────

export interface OpenRequest { sessionId: string; tab: ArtifactTab; n: number }
let request: OpenRequest | null = null;
const requestListeners = new Set<() => void>();

/** Asks the session's chat to show an artifact (a card's strip, the thread's "To look at" line).
    The chat takes it when it is open, or as soon as it opens. */
export function openArtifacts(sessionId: string, tab: ArtifactTab): void {
  request = { sessionId, tab, n: (request?.n ?? 0) + 1 };
  for (const cb of [...requestListeners]) cb();
}

/** The request waiting for this session's chat, if any; `takeRequest` clears it once shown. */
export function useOpenRequest(sessionId: string): OpenRequest | null {
  return useSyncExternalStore(
    (cb) => { requestListeners.add(cb); return () => { requestListeners.delete(cb); }; },
    () => (request?.sessionId === sessionId ? request : null),
    () => null,
  );
}

export function takeRequest(taken: OpenRequest): void {
  if (request === taken) request = null;
}
