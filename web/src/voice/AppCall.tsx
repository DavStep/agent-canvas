// The call's few hooks into the page: the globe button wearing the call's avatar while a call is on
// (the pixel globe, coarser, so it reads as the idle globe come alive; or the letter globe),
// the agent's panel opening when a call starts (so its layer is in view), and ⇧⌘J.
import { useEffect, useMemo, useRef } from 'react';
import { AgentButton, type AgentButtonProps } from '../agent/AgentOrb.tsx';
import { BUTTON_TUNING } from './letterGlobe.ts';
import { CamoDisc, LetterGlobe } from './LetterGlobe.tsx';
import { useVoiceSettings } from './settings.ts';
import { moodOf } from './CallLayer.tsx';
import { useCallApi, useCallState } from './useCall.tsx';

/** The button's disc: about one pixel cell per two CSS pixels, as the idle globe draws. */
const BUTTON_CELLS = 25;

/** ⇧⌘J starts a call with the canvas agent, or ends the one that is on. */
export const isCallShortcut = (e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): boolean =>
  e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'j';

export function CallAgentButton(props: Omit<AgentButtonProps, 'call'>) {
  const api = useCallApi();
  const s = useCallState();
  const look = useVoiceSettings().style;
  const turns = useMemo(() => (s.on ? api?.turns() ?? [] : []), [api, s.on, s.heard, s.said]);
  const call = s.on ? {
    globe: look === 'dots'
      ? <CamoDisc mood={moodOf(s)} cells={BUTTON_CELLS} className="agent-call-globe agent-call-disc" />
      : <LetterGlobe mood={moodOf(s)} turns={turns} tuning={BUTTON_TUNING} spin={false} className="agent-call-globe" />,
    label: s.muted ? 'on a call, muted' : 'on a call',
  } : null;
  return <AgentButton {...props} call={call} />;
}

/** Opens the agent's panel when a call starts with it closed, and answers ⇧⌘J. */
export function CallKeeper({ panelOpen, openPanel }: { panelOpen: boolean; openPanel(): void }) {
  const api = useCallApi();
  const s = useCallState();
  const was = useRef(false);
  useEffect(() => {
    if (s.on && !was.current && !panelOpen) openPanel();
    was.current = s.on;
  }, [s.on, panelOpen, openPanel]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isCallShortcut(e) || !api) return;
      e.preventDefault();
      if (api.state.on) api.hangUp(null);
      else void api.start();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [api]);
  return null;
}
