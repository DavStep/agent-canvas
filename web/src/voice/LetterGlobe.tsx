// The call's avatar as a React element: the pixel globe (voicestage's camouflage disc) or, picked in
// Settings → Voice, the letter globe, mounted once and told the call's mood and words as they change.
import { useEffect, useRef } from 'react';
import { mountCamo, type DiscHandle } from './camoDisc.ts';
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

export function CamoDisc({ mood, className, cells }: { mood: GlobeMood; className?: string; cells?: number }) {
  const host = useRef<HTMLDivElement>(null);
  const disc = useRef<DiscHandle | null>(null);
  const first = useRef(mood);
  first.current = mood;
  useEffect(() => {
    if (!host.current) return;
    const d = mountCamo(host.current, { cells });
    d.setMood(first.current);
    disc.current = d;
    return () => { d.stop(); disc.current = null; };
  }, [cells]);
  useEffect(() => { disc.current?.setMood(mood); }, [mood]);
  return <div ref={host} className={`camo-host${className ? ` ${className}` : ''}`} aria-hidden="true" />;
}

export function CallAvatar({ look, mood, turns, className }: { look: CallStyle; mood: GlobeMood; turns: readonly Turn[]; className?: string }) {
  return look === 'dots'
    ? <CamoDisc mood={mood} className={`call-disc${className ? ` ${className}` : ''}`} />
    : <LetterGlobe mood={mood} turns={turns} className={`call-letters${className ? ` ${className}` : ''}`} />;
}
