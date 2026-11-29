// The canvas agent's orb (the dot-matrix planet, here showing the agent's state) and
// the round button on the canvas that carries it. The state is a soft glow behind the globe in the
// state's colour, the planet itself white in every state (agent.css); its name says it in words, and a "!" marks
// the two states that want the owner to act.
import type { ReactNode } from 'react';
import { EXIT_MS } from '../useClosing.ts';
import { useLingering } from '../useLingering.ts';
import type { OrbKind, OrbState } from './agent.ts';
import { IdleGlobe } from './IdleGlobe.tsx';

/** `globe`: drawn over the turning dot planet (the letter globe, during a voice call). The two
    cross-fade: the planet holds still under the call's globe, and the call's globe stays a
    moment to fade out when the call ends (motion.css). */
/** `socket`: the ball has flown off to be the agent's panel (morph.ts); its rings stay in place. */
export function AgentOrb({ kind, size, globe, listen = false, socket = false }: { kind: OrbKind; size: number; globe?: ReactNode; listen?: boolean; socket?: boolean }) {
  const call = useLingering(globe ? <CallGlobe>{globe}</CallGlobe> : null, EXIT_MS);
  return (
    <span className={`agent-orb is-${kind}${globe ? ' is-on-call' : ''}${socket ? ' is-socket' : ''}`} style={{ width: size, height: size }} aria-hidden="true">
      <IdleGlobe kind={kind} paused={Boolean(globe)} listen={listen} ball={!socket} />
      {call}
    </span>
  );
}

function CallGlobe({ closing, children }: { closing?: boolean; children: ReactNode }) {
  return <span className={`agent-call-slot${closing ? ' is-closing' : ''}`}>{children}</span>;
}

/** The globe on the canvas, in CSS pixels: large enough to read as the agent's presence, as the
    reference video's globe does, inside a round hit area a little larger (agent.css). */
export const BUTTON_GLOBE = 64;

export interface AgentButtonProps {
  orb: OrbState;
  /** The agent's panel is open. */
  open: boolean;
  /** Opens the panel, or closes it when open. `keyboard`: pressed with a key, not the pointer. */
  onToggle(keyboard: boolean): void;
  /** A voice call is on: its ring follows the owner's voice, or (letters picked) the orb becomes
      the call's small letter globe (voice/AppCall.tsx). */
  call?: { globe: ReactNode | null; label: string } | null;
  /** The ball is away: the panel is open, or the ball is on its way there or back (morph.ts). Its
      rings stay in the corner, turning at full opacity, an empty socket it flies home into. */
  socket?: boolean;
}

/** The orb as the canvas's own control, pinned to the workspace's bottom-left corner (it stays put
    while the board pans and zooms). Its state glows behind it, the planet staying white; needs you and
    interrupted add a "!" (amber and red, the two closest to tell apart without colour). Replied
    and to look at carry no mark: the colour and the name say it. */
export function AgentButton({ orb, open, onToggle, call, socket = false }: AgentButtonProps) {
  // On a call the call's own globe stands in the corner, so the ball never leaves.
  const away = socket && !call;
  const name = call ? `${orb.name}, ${call.label}` : orb.name;
  return (
    <button
      type="button"
      className={`canvas-corner-button agent-btn is-${orb.kind}${open ? ' is-open' : ''}${call ? ' is-calling' : ''}${away ? ' is-socket' : ''}`}
      data-testid="agent-orb"
      data-state={orb.kind}
      data-call={call ? 'on' : undefined}
      aria-label={name}
      aria-expanded={open}
      aria-keyshortcuts="Meta+J"
      title={`${name} (⌘J)`}
      onClick={(e) => onToggle(e.detail === 0)}
    >
      <AgentOrb kind={orb.kind} size={BUTTON_GLOBE} globe={call?.globe ?? undefined} listen={Boolean(call)} socket={away} />
      {(orb.kind === 'needs' || orb.kind === 'interrupted') && (
        <span className="agent-badge" aria-hidden="true">
          <svg width="10" height="10" viewBox="0 0 12 12"><path d="M6 2v5M6 9.6v.4" /></svg>
        </span>
      )}
    </button>
  );
}
