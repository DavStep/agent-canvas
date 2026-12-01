// How a walkthrough's evidence is laid out and how its viewer zooms. Pure, so the rules are tested
// without a page: what the session listed comes first, in its own order; what the app only found
// follows, with tiny crops and near-blank pages last so they fold away behind the disclosure.
import type { MediaArtifact } from '../../../shared/artifacts.ts';

/** With nothing listed (no manifest, or one that names no media), this many found items show at once. */
export const SHOWN_UNLISTED = 4;

export interface EvidenceGroups {
  /** Drawn in the open grid. */
  primary: MediaArtifact[];
  /** Drawn behind a disclosure, collapsed when long. */
  other: MediaArtifact[];
  /** What the disclosure is called: "Also found" beside listed media, "More evidence" otherwise. */
  otherLabel: string;
}

export function evidenceGroups(media: readonly MediaArtifact[]): EvidenceGroups {
  const listed = media.filter((m) => m.listed);
  const found = media.filter((m) => !m.listed);
  const unlisted = [...found.filter((m) => !m.compact), ...found.filter((m) => m.compact)];
  if (listed.length > 0) return { primary: listed, other: unlisted, otherLabel: 'Also found' };
  return { primary: unlisted.slice(0, SHOWN_UNLISTED), other: unlisted.slice(SHOWN_UNLISTED), otherLabel: 'More evidence' };
}

/** A trackpad pinch (a wheel with ctrlKey) zooms at the board's own rate (usePanZoom.ts). */
const PINCH_RATE = 0.01;
const PINCH_MAX = 25;
/** A plain scroll zooms gently: a two-finger swipe adds up to hundreds of pixels, a wheel notch to about 100. */
const SCROLL_RATE = 0.002;
const SCROLL_MAX = 240;
const LINE_PX = 16;

/** The factor one wheel event multiplies the zoom by. */
export function wheelZoomFactor(e: { deltaY: number; deltaMode: number; ctrlKey: boolean }): number {
  const px = e.deltaY * (e.deltaMode === 1 ? LINE_PX : 1);
  const [rate, max] = e.ctrlKey ? [PINCH_RATE, PINCH_MAX] : [SCROLL_RATE, SCROLL_MAX];
  return Math.exp(-Math.max(-max, Math.min(max, px)) * rate);
}
