// The call, over the canvas agent's panel, as voicestage's "Panel" call view (axolotl #6193) shows
// it: the agent as a pixel globe in the middle, what it says in a monospace caption under it, and
// at the bottom the chats' composer (chat/Composer.tsx's look) for the call: the state and an Alpha
// pill, what the owner is saying (or a field to type into), the mode, and round Mute and End
// buttons. While the microphone is open the composer's light rises with the owner's voice
// (chat/ComposerGlow.tsx). Docked it covers the panel's
// thread; full, the window. A call that ended for a reason says why, with Close and Call again.
//
// Adapted from voicestage by snek-git, used with permission (web/js/panel.js and its CSS). See NOTICE.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CallLogEvent } from '../../../shared/voice.ts';
import type { CallState } from './call.ts';
import type { GlobeMood } from './letterGlobe.ts';
import { CallAvatar } from './LetterGlobe.tsx';
import { ComposerGlow } from '../chat/ComposerGlow.tsx';
import { realtimeVoiceOf, useVoiceSettings } from './settings.ts';
import { useCallApi, useCallState } from './useCall.tsx';

export function moodOf(s: Pick<CallState, 'on' | 'muted' | 'phase'>): GlobeMood {
  if (!s.on) return 'ended';
  if (s.muted) return 'muted';
  return s.phase;
}

const PHASE_WORDS: Record<GlobeMood, string> = {
  connecting: 'Connecting',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
  acting: 'Showing you',
  muted: 'Muted',
  ended: 'Call ended',
};

const MODE_WORDS: Record<NonNullable<CallState['mode']>, string> = {
  realtime: 'Realtime',
  speech: 'Speech',
  preview: 'Preview',
};

export function statusText(s: CallState): string {
  const mood = moodOf(s);
  if (mood === 'connecting' && s.step) return `Connecting · ${s.step}`;
  if (mood === 'connecting') return 'Connecting…';
  if (mood === 'listening' && s.mode === 'speech' && s.listenWith === 'none') return 'Type to talk';
  return PHASE_WORDS[mood];
}

/** voicestage's microphone, and its crossed-out one while muted. */
const MicIcon = ({ off, size = 18 }: { off?: boolean; size?: number }) => off ? (
  <svg className="i" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 3l18 18M9 9v2a3 3 0 0 0 5 2.2M15 10V6a3 3 0 0 0-5.7-1.3M5 11a7 7 0 0 0 11.5 5.4M19 11a7 7 0 0 1-.5 2.6M12 18v3" />
  </svg>
) : (
  <svg className="i" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);
const EndIcon = () => (
  <svg className="i" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
);
const ExpandIcon = () => (
  <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" /></svg>
);
const CollapseIcon = () => (
  <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 6.5h-4v-4M9.5 6.5 14 2M2.5 9.5h4v4M6.5 9.5 2 14" /></svg>
);

function ToolLog() {
  const api = useCallApi();
  const [, tick] = useState(0);
  useEffect(() => api?.onLog(() => tick((n) => n + 1)), [api]);
  const log = api?.log() ?? EMPTY_LOG;
  const shown = log.filter((e) => e.type === 'tool_call' || e.type === 'tool_result' || e.type === 'write_gate' || e.type === 'point' || e.type === 'error').slice(-40);
  return (
    <details className="call-log" data-testid="call-tool-log">
      <summary>Tool log</summary>
      <ol>
        {shown.map((e, i) => <li key={`${e.at}-${i}`}><code>{logLine(e)}</code></li>)}
      </ol>
    </details>
  );
}
const EMPTY_LOG: readonly CallLogEvent[] = [];
const logLine = (e: CallLogEvent): string => {
  const brief = (v: unknown) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s && s.length > 140 ? `${s.slice(0, 139)}…` : s ?? ''; };
  switch (e.type) {
    case 'tool_call': return `→ ${String(e.name)}(${brief(e.args)})`;
    case 'tool_result': return `← ${String(e.name)}${e.isError ? ' error' : ''}${typeof e.ms === 'number' ? ` ${e.ms} ms` : ''}: ${brief(e.result)}`;
    case 'write_gate': return `gate ${String(e.name ?? e.id)}: ${String(e.verdict ?? (e.ok ? 'yes' : 'no'))}`;
    case 'point': return `point ${String(e.name)} (${String(e.source)})`;
    default: return `${e.type}: ${brief(e.message)}`;
  }
};

export function CallLayer({ onClose }: { onClose(): void }) {
  const api = useCallApi();
  const s = useCallState();
  const settings = useVoiceSettings();
  const [typed, setTyped] = useState('');
  const endButton = useRef<HTMLButtonElement>(null);
  const said = useRef<HTMLDivElement>(null);
  const turns = useMemo(() => api?.turns() ?? [], [api, s.heard, s.said]);
  const ended = !s.on && s.error !== null;

  // Esc hangs up (before the page's own Esc closes the panel), unless a field wants it.
  useEffect(() => {
    if (!s.on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[popover]:popover-open') || (e.target instanceof Element && e.target.closest('dialog'))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      api?.hangUp(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [api, s.on]);

  // Focus starts on End, the one control every call has.
  // Not drawn as keyboard focus: the call opened by pointer or voice, and the ring would read as a state.
  useEffect(() => { if (s.on) endButton.current?.focus({ preventScroll: true, focusVisible: false } as FocusOptions); }, [s.on]);
  // The caption keeps its newest line in view; the globe above it never moves.
  useEffect(() => { const el = said.current; if (el) el.scrollTop = el.scrollHeight; }, [s.said, s.error]);

  if (!api || (!s.on && !ended)) return null;
  const mood = moodOf(s);
  const full = s.view === 'full';
  const submit = (e: { preventDefault(): void }) => {
    e.preventDefault();
    if (!typed.trim()) return;
    api.ask(typed);
    setTyped('');
  };
  const heardLine = ended ? '' : s.heard.trim();
  const caption = ended ? s.error ?? '' : s.said.trim();
  const hint = !s.on ? '' : mood === 'connecting' ? 'Getting a line…' : s.mode === 'speech' && s.listenWith === 'none' ? 'Type and press Enter' : 'Speak, or type and press Enter';
  // The light follows the microphone while the line is open, not muted, and something listens.
  const glow = s.on && !s.muted && mood !== 'connecting' && !(s.mode === 'speech' && s.listenWith === 'none');

  return (
    <section className={`call-layer is-${full ? 'full' : 'docked'}${ended ? ' is-ended' : ''}`} aria-label="Voice call" data-testid="call-layer" data-phase={mood}>
      {full ? (
        <header className="call-top">
          <h2>{s.title || 'Voice call'}</h2>
          {!ended && <button type="button" className="call-icon" aria-label="Dock the call" title="Dock to the side" onClick={() => api.setView('docked')}><CollapseIcon /></button>}
        </header>
      ) : !ended && (
        <button type="button" className="call-icon call-expand" aria-label="Full screen call" title="Fullscreen" onClick={() => api.setView('full')}><ExpandIcon /></button>
      )}

      <div className="call-mid">
        <CallAvatar look={settings.style} mood={mood} turns={turns} className="call-avatar" />
        <div ref={said} className={`call-said${ended ? ' is-reason' : ''}`} aria-live="off" data-testid="call-said">{caption}</div>
      </div>

      {s.gate && (
        <div className="call-gate" role="alertdialog" aria-label="Confirm a change" data-testid="call-gate">
          <p className="call-gate-q"><strong>{s.gate.label}</strong></p>
          <p className="call-gate-hint">Say yes or no, or press:</p>
          <div className="call-gate-actions">
            <button type="button" className="t-btn" data-testid="call-gate-yes" onClick={() => api.answerGate(true)}>Confirm</button>
            <button type="button" className="t-btn outline" data-testid="call-gate-no" onClick={() => api.answerGate(false)}>Cancel</button>
          </div>
        </div>
      )}
      {s.on && s.error && <p className="call-note" role="alert">{s.error}</p>}

      <div className="composer call-composer" data-glow={glow ? 'on' : 'off'}>
        <ComposerGlow active={glow} />
        <p className={`cp-status call-status is-${mood}`} role="status" aria-live="polite" data-testid="call-status">
          <span className="cp-dot" aria-hidden="true" /><span className="call-status-word">{ended ? 'Call ended' : statusText(s)}</span><span className="call-alpha">Alpha</span>
        </p>
        <form className="call-input" onSubmit={submit}>
          {!typed && <div className={`call-heard${heardLine && !s.heardDone ? ' is-partial' : ''}${heardLine ? '' : ' is-hint'}`} aria-hidden={!heardLine}>{heardLine || hint}</div>}
          <textarea className="cp-field" value={typed} rows={2} disabled={!s.on} aria-label="Type to the agent"
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(e); } }} />
        </form>
        <div className="cp-bar">
          <span className="cp-chip call-mode">{s.mode ? MODE_WORDS[s.mode] : 'Voice'}</span>
          {ended ? (
            <span className="cp-end">
              <button type="button" className="call-pill" onClick={() => { api.dismiss(); onClose(); }}>Close</button>
              <button type="button" className="call-pill is-primary" data-testid="call-again" onClick={() => { api.dismiss(); void api.start(); }}>Call again</button>
            </span>
          ) : (
            <span className="cp-end">
              <button type="button" className={`cp-round${s.muted ? ' is-white' : ''}`} aria-pressed={s.muted} data-testid="call-mute"
                aria-label={s.muted ? 'Unmute' : 'Mute'} title={s.muted ? 'Unmute' : 'Mute'}
                onClick={() => api.setMuted(!s.muted)}><MicIcon off={s.muted} /></button>
              <button ref={endButton} type="button" className="cp-round is-white" data-testid="call-end" aria-keyshortcuts="Escape"
                aria-label="End call" title="End call (Esc)" onClick={() => api.hangUp(null)}><EndIcon /></button>
            </span>
          )}
        </div>
      </div>
      {settings.toolLog && <ToolLog />}
    </section>
  );
}

/** The canvas agent's composer asks for a question rather than a message. */
export const AGENT_PLACEHOLDER = 'Ask the canvas agent…';

/** voicestage's voice button mark: five bars of a sound wave. */
const WaveIcon = () => (
  <svg className="i" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" /></svg>
);

/** The composer's voice button: starts a call with the canvas agent. Hovering it warms up the
    realtime connection when that is the mode. */
export function MicButton({ disabled }: { disabled?: boolean }) {
  const api = useCallApi();
  const s = useCallState();
  const settings = useVoiceSettings();
  if (!api) return null;
  return (
    <button type="button" className={`cp-round cp-mic${s.on ? ' is-on' : ''}`} data-testid="composer-mic"
      aria-label={s.on ? 'End the voice call' : 'Talk to the canvas agent'} title={s.on ? 'End the call (Esc)' : 'Voice mode'}
      aria-pressed={s.on} disabled={disabled && !s.on}
      onPointerEnter={() => { if (!s.on && settings.mode === 'realtime') void window.canvasVoice?.prewarm({ voice: realtimeVoiceOf(settings) }).catch(() => {}); }}
      onClick={() => (s.on ? api.hangUp(null) : void api.start())}>
      <WaveIcon />
    </button>
  );
}
