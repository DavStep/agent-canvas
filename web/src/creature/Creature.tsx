// A session's provider as an abstract mark of round dots, shaded in three tones of its colour.
import { memo } from 'react';
import type { CreatureState, PortraitKind } from './generate.ts';

export type CreatureSize = 20 | 24 | 40 | 72;

export interface CreatureProps {
  provider: PortraitKind;
  state: CreatureState;
  size: CreatureSize;
  /** 'agent': a configured ACP agent with the generic icon; Claude's mark in the agent colour. */
  variant?: 'agent';
  /** The accessible name, when it isn't the provider's (an ACP agent's name). */
  label?: string;
}

const LABEL: Record<PortraitKind, string> = { claude: 'Claude Code', codex: 'Codex', orchestrator: 'Project orchestrator' };

// Batch round dots by tone so a full canvas needs only three paths per mark.
function dot(x: number, y: number, radius: number): string {
  const r = Number(radius.toFixed(2));
  return `M${(x - r).toFixed(2)} ${y.toFixed(2)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
}

function codex(mini: boolean) {
  const paths = ['', '', ''];
  const n = mini ? 3 : 5;
  const pitch = mini ? 5.1 : 3.25;
  for (let row = -n; row <= n; row++) {
    for (let col = -n; col <= n; col++) {
      const x = col / n;
      const y = row / n;
      if (Math.hypot(x, y) > 1.03) continue;
      // A ribbon of light bends through the sphere. Smaller dots give the far side depth.
      const distance = Math.abs(y + 0.48 * Math.sin(2.8 * x) + 0.12 - 0.34 * x);
      const tone = distance < 0.23 ? 2 : distance < 0.67 ? 1 : 0;
      paths[tone] += dot(20 + pitch * col, 20 + pitch * row, pitch * [0.23, 0.35, 0.46][tone]!);
    }
  }
  return paths;
}

function claude(mini: boolean) {
  const paths = ['', dot(20, 20, mini ? 2.9 : 2), ''];
  const spokes = mini ? 8 : 11;
  // Leave a little air around the central dot, swell at mid-ray, taper to pinpoints.
  const radii = mini ? [1.65, 2.45, 1.25] : [1.15, 1.95, 1.55, 0.9];
  const rings = mini ? [6.3, 11.6, 16.8] : [4.6, 8.7, 12.8, 16.9];
  for (let spoke = 0; spoke < spokes; spoke++) {
    const angle = spoke * 2 * Math.PI / spokes - 1.74;
    rings.forEach((distance, index) => {
      const tone = index === 0 ? 1 : Math.cos(angle + 1.9) > 0.3 ? 2 : 1;
      const radius = radii[index]!;
      const length = distance * (spoke % 2 ? 0.92 : 1);
      paths[tone] += dot(20 + length * Math.cos(angle), 20 + length * Math.sin(angle), radius);
    });
  }
  return paths;
}

// The project orchestrator: a honeycomb cluster, the sessions it coordinates around a lit centre.
function orchestrator(mini: boolean) {
  const paths = ['', '', ''];
  const n = mini ? 1 : 2;
  const pitch = mini ? 11.4 : 7.4;
  for (let q = -n; q <= n; q++) {
    for (let r = -n; r <= n; r++) {
      const ring = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
      if (ring > n) continue;
      const x = 20 + pitch * (q + r / 2);
      const y = 20 + pitch * r * Math.sqrt(3) / 2;
      // Corners of the outer ring stay full; the dots between them are smaller and darker.
      const between = ring === 2 && q !== 0 && r !== 0 && q + r !== 0;
      const tone = ring === 0 ? 2 : between ? 0 : 1;
      const radius = mini ? (ring === 0 ? 4.6 : 3.9) : ring === 0 ? 3.1 : between ? 1.7 : 2.5;
      paths[tone] += dot(x, y, radius);
    }
  }
  return paths;
}

const MARKS: Record<PortraitKind, { small: string[]; full: string[] }> = {
  codex: { small: codex(true), full: codex(false) },
  claude: { small: claude(true), full: claude(false) },
  orchestrator: { small: orchestrator(true), full: orchestrator(false) },
};

export const Creature = memo(function Creature({ provider, state, size, variant, label }: CreatureProps) {
  const quiet = state === 'idle' || state === 'unknown';
  const paths = MARKS[provider][size <= 24 ? 'small' : 'full'];
  return (
    <span className={`cr cr-${size}${quiet ? ' is-quiet' : ''}`} style={{ width: size, height: size }}
      data-provider={provider} data-variant={variant} data-state={state} role="img" aria-label={label ?? LABEL[provider]}>
      <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
        {paths.map((d, i) => d && <path key={i} className={['s', 'b', 'h'][i]} d={d} />)}
      </svg>
      {state === 'needs_you' && <i className="cr-attention" />}
    </span>
  );
});
