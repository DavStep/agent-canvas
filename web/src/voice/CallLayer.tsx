// The call, over the canvas agent's panel: the avatar, what is being heard and said, the change
// waiting for a yes, a field to type into, Mute and End. Docked, the panel's thread shows dimmed
// beneath it; full, it covers the window. A call that ended for a reason says why, with Call again.
//
// Adapted from voicestage by snek-git, used with permission (web/js/panel.js and screen.js, the
// "Layer" call view). See NOTICE.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { CallLogEvent } from '../../../shared/voice.ts';
import type { CallState } from './call.ts';
import type { GlobeMood } from './letterGlobe.ts';
import { CallAvatar } from './LetterGlobe.tsx';
import { useVoiceSettings } from './settings.ts';
import { useCallApi, useCallState } from './useCall.tsx';

export function moodOf(s: Pick<CallState, 'on' | 'muted' | 'phase'>): GlobeMood {
  if (!s.on) return 'ended';
  if (s.muted) return 'muted';
  return s.phase;
}

const PHASE_WORDS: Record<GlobeMood, string> = {
  connecting: 'Connecting…',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
  acting: 'Working on the canvas',
  muted: 'Muted',
  ended: 'Call ended',
};

const MODE_WORDS: Record<NonNullable<CallState['mode']>, string> = {
  realtime: 'Realtime voice',
  speech: 'Speech',
  preview: 'Preview, no microphone',
};

export function statusText(s: CallState): string {
  const mood = moodOf(s);
  if (mood === 'connecting' && s.step) return `Connecting · ${s.step}`;
  if (mood === 'listening' && s.mode === 'speech' && s.listenWith === 'none') return 'Type to talk';
  return PHASE_WORDS[mood];
}

const MicIcon = ({ off }: { off?: boolean }) => (
  <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="5.75" y="1.75" width="4.5" height="8" rx="2.25" />
    <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.25" />
    {off && <path d="M2.5 2.5l11 11" />}
  </svg>
);
const EndIcon = () => (
  <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 9.2c3.6-2.9 8.4-2.9 12 0l-1.4 1.9-2.4-.9V8.4a7 7 0 0 0-4.4 0v1.8l-2.4.9Z" /></svg>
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
  useEffect(() => { if (s.on) endButton.current?.focus({ preventScroll: true }); }, [s.on]);

  if (!api || (!s.on && !ended)) return null;
  const mood = moodOf(s);
  const full = s.view === 'full';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!typed.trim()) return;
    api.ask(typed);
    setTyped('');
  };
  const heardLine = s.heard.trim();
  const saidLine = s.said.trim();

  return (
    <section className={`call-layer is-${full ? 'full' : 'docked'}${ended ? ' is-ended' : ''}`} aria-label="Voice call" data-testid="call-layer" data-phase={mood}>
      <header className="call-top">
        <div className="call-heading">
          <h2>{s.title || 'Voice call'}</h2>
          <span className="call-mode">{s.mode ? MODE_WORDS[s.mode] : ''}</span>
        </div>
        {!ended && (
          <button type="button" className="cs-icon" aria-label={full ? 'Dock the call' : 'Full screen call'} title={full ? 'Dock' : 'Full screen'}
            onClick={() => api.setView(full ? 'docked' : 'full')}>{full ? <CollapseIcon /> : <ExpandIcon />}</button>
        )}
      </header>

      <div className="call-stage">
        <CallAvatar look={settings.style} mood={mood} turns={turns} className="call-avatar" />
        <p className={`call-status is-${mood}`} role="status" aria-live="polite" data-testid="call-status">
          <span className="call-dot" aria-hidden="true" />{ended ? `Call ended: ${s.error}` : statusText(s)}
        </p>
      </div>

      {!ended && (
        <div className="call-captions" aria-live="off">
          {heardLine && <p className={`call-heard${s.heardDone ? '' : ' is-partial'}`}><span className="call-who">You</span>{heardLine}</p>}
          {saidLine && <p className="call-said"><span className="call-who">Agent</span>{saidLine}</p>}
          {s.error && <p className="call-note" role="alert">{s.error}</p>}
        </div>
      )}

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

      {ended ? (
        <div className="call-controls">
          <button type="button" className="t-btn" data-testid="call-again" onClick={() => { api.dismiss(); void api.start(); }}>Call again</button>
          <button type="button" className="t-btn outline" onClick={() => { api.dismiss(); onClose(); }}>Close</button>
        </div>
      ) : (
        <>
          <form className="call-type" onSubmit={submit}>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type to the agent…" aria-label="Type to the agent" />
          </form>
          <div className="call-controls">
            <button type="button" className={`call-btn${s.muted ? ' is-on' : ''}`} aria-pressed={s.muted} data-testid="call-mute"
              onClick={() => api.setMuted(!s.muted)}><MicIcon off={s.muted} /><span>{s.muted ? 'Unmute' : 'Mute'}</span></button>
            <button ref={endButton} type="button" className="call-btn is-end" data-testid="call-end" aria-keyshortcuts="Escape"
              onClick={() => api.hangUp(null)}><EndIcon /><span>End</span></button>
          </div>
        </>
      )}
      {settings.toolLog && <ToolLog />}
    </section>
  );
}

/** The composer's microphone: starts a call with the canvas agent. Hovering it warms up the
    realtime connection when that is the mode. */
export function MicButton({ disabled }: { disabled?: boolean }) {
  const api = useCallApi();
  const s = useCallState();
  const settings = useVoiceSettings();
  if (!api) return null;
  return (
    <button type="button" className={`icon-btn cp-mic${s.on ? ' is-on' : ''}`} data-testid="composer-mic"
      aria-label={s.on ? 'End the voice call' : 'Talk to the canvas agent'} title={s.on ? 'End the call (Esc)' : 'Talk to the canvas agent'}
      aria-pressed={s.on} disabled={disabled && !s.on}
      onPointerEnter={() => { if (!s.on && settings.mode === 'realtime') void window.canvasVoice?.prewarm({ voice: settings.realtimeVoice }).catch(() => {}); }}
      onClick={() => (s.on ? api.hangUp(null) : void api.start())}>
      <MicIcon />
    </button>
  );
}
