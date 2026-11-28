// The call's avatar as a React element: the canvas agent's own globe, the bottom-left button's,
// scaled up (agent/IdleGlobe.tsx; at work while the agent thinks or speaks, its ring following the
// owner's voice) or, picked in Settings → Voice, the letter globe, mounted once and told the call's
// mood and words as they change.
import { useEffect, useRef } from 'react';
import { IdleGlobe } from '../agent/IdleGlobe.tsx';
import type { IdleGlobeKind } from '../agent/idleGlobe.ts';
import { mountGlobe, type GlobeHandle, type GlobeMood, type GlobeTuning } from './letterGlobe.ts';
import type { CallStyle } from './settings.ts';
import type { Turn } from './transcript.ts';

export function LetterGlobe({ mood, turns, tuning, className, spin = true }: { mood: GlobeMood; turns: readonly Turn[]; tuning?: GlobeTuning; className?: string; spin?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const globe = useRef<GlobeHandle | null>(null);
  const first = useRef({ mood, turns });
  first.current = { mood, turns };
  useEffect(() => {
    if (!host.current) return;
    const g = mountGlobe(host.current, { tuning, spin });
    g.setMood(first.current.mood);
    g.setTurns(first.current.turns);
    globe.current = g;
    return () => { g.stop(); globe.current = null; };
  }, [tuning, spin]);
  useEffect(() => { globe.current?.setMood(mood); }, [mood]);
  useEffect(() => { globe.current?.setTurns(turns); }, [turns]);
  return <div ref={host} className={`letter-globe${className ? ` ${className}` : ''}`} aria-hidden="true" />;
}

/** The globe's state for each mood of the call: it turns faster and breathes while the agent
    thinks, acts or speaks, and turns calmly while it listens. */
export const globeKindOf = (m: GlobeMood): IdleGlobeKind => (m === 'speaking' || m === 'thinking' || m === 'acting' ? 'working' : 'idle');

export function CallAvatar({ look, mood, turns, className }: { look: CallStyle; mood: GlobeMood; turns: readonly Turn[]; className?: string }) {
  return look === 'dots'
    ? <span className={`call-disc call-globe${className ? ` ${className}` : ''}`} data-testid="call-globe"><IdleGlobe kind={globeKindOf(mood)} listen={mood === 'listening'} /></span>
    : <LetterGlobe mood={mood} turns={turns} className={`call-letters${className ? ` ${className}` : ''}`} />;
}
