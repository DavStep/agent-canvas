// A running turn in one line (Clean answers): the agent's portrait at work, then the step it is on.
// A new step rolls in from below and the last one rolls away above it; the same step only updates
// its words. It opens, as a finished turn's Process does, to every step so far.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { FoldedTurn, LiveStep } from '../cleanTurns.ts';
import { Chevron } from './ToolRow.tsx';

/** How long the last step takes to roll away: matches --t-exit (motion.css). */
const LIVE_EXIT_MS = 140;

/** `agent`: the session's creature in its live state; it types while the turn works. */
export function LiveLine({ turn, step, open, agent, onToggle }: { turn: FoldedTurn; step: LiveStep; open: boolean; agent: ReactNode; onToggle(): void }) {
  const last = useRef(step);
  const [leaving, setLeaving] = useState<LiveStep | null>(null);
  useLayoutEffect(() => {
    const was = last.current;
    if (was.id === step.id) return;
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setLeaving(was);
    const timer = setTimeout(() => setLeaving(null), LIVE_EXIT_MS);
    return () => clearTimeout(timer);
  }, [step.id]);
  useLayoutEffect(() => { last.current = step; });
  const count = `${turn.steps} ${turn.steps === 1 ? 'step' : 'steps'}`;
  return (
    <div className="t-process t-live" data-turn={turn.key}>
      <button type="button" className="t-activity t-live-toggle" aria-expanded={open} onClick={onToggle}
        aria-label={`${step.working ? 'Working' : 'Paused'}: ${step.text}${turn.steps > 0 ? `. ${count} so far` : ''}`}>
        <Chevron open={open} />
        <span className="t-live-agent" aria-hidden="true">{agent}</span>
        <span className="t-live-now">
          {leaving && <span key={`gone-${leaving.id ?? ''}`} className="t-live-step is-leaving" aria-hidden="true">{leaving.text}</span>}
          <span key={step.id ?? 'start'} className="t-live-step" title={step.text}>{step.text}</span>
        </span>
        {turn.steps > 1 && <span className="t-live-count">{count}</span>}
      </button>
    </div>
  );
}
