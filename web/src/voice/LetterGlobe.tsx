// The call's avatar as a React element: the letter globe (or, picked in Settings, the camouflage
// disc), mounted once and told the call's mood and words as they change.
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

function CamoDisc({ mood, className }: { mood: GlobeMood; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const disc = useRef<DiscHandle | null>(null);
  const first = useRef(mood);
  first.current = mood;
  useEffect(() => {
    if (!host.current) return;
    const d = mountCamo(host.current);
    d.setMood(first.current);
    disc.current = d;
    return () => { d.stop(); disc.current = null; };
  }, []);
  useEffect(() => { disc.current?.setMood(mood); }, [mood]);
  return <div ref={host} className={`camo-host${className ? ` ${className}` : ''}`} aria-hidden="true" />;
}

export function CallAvatar({ look, mood, turns, className }: { look: CallStyle; mood: GlobeMood; turns: readonly Turn[]; className?: string }) {
  return look === 'dots' ? <CamoDisc mood={mood} className={className} /> : <LetterGlobe mood={mood} turns={turns} className={className} />;
}
