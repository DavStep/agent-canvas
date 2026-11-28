// Settings → Voice: how a call with the canvas agent talks. Speech needs nothing more (the Mac's
// own recognition and voices); Realtime uses an OpenAI key, kept in the Keychain by the main
// process. The page sends the key once to be saved and only ever learns whether there is one.
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_REALTIME_VOICE, REALTIME_VOICES, type VoiceBridge, type VoiceStatus } from '../../../shared/voice.ts';
import { Picker } from '../chat/Composer.tsx';
import { errorText } from '../preview/BrowserTab.tsx';
import { realtimeVoiceOf, saveVoiceSettings, useVoiceSettings, type CallStyle, type VoiceSettings as Settings } from '../voice/settings.ts';
import { speakingVoice } from '../voice/speech.ts';
import { betterVoiceHint, butlerVoice, PREVIEW_LINE } from '../voice/voices.ts';

const MODES = [{ id: 'speech', label: 'Speech (no key)' }, { id: 'realtime', label: 'Realtime (OpenAI key)' }];
const LOOKS: Record<CallStyle, string> = { dots: 'Pixel globe', letters: 'Letter globe' };

function useSystemVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    if (typeof speechSynthesis === 'undefined') return;
    const read = () => setVoices(speechSynthesis.getVoices());
    read();
    speechSynthesis.addEventListener('voiceschanged', read);
    return () => speechSynthesis.removeEventListener('voiceschanged', read);
  }, []);
  return voices;
}

/** The Speaking voice picker: the default first, named for the voice it comes to (voices.ts). */
function speechOptions(voices: readonly SpeechSynthesisVoice[]): { id: string; label: string }[] {
  const lang = (navigator.language || 'en').slice(0, 2);
  const mine = voices.filter((v) => v.lang.startsWith(lang));
  const butler = lang === 'en' ? butlerVoice(voices) : null;
  return [{ id: '', label: butler ? `Automatic · ${butler.name}` : 'System voice' }, ...(mine.length ? mine : voices).map((v) => ({ id: v.name, label: `${v.name} (${v.lang})` }))];
}

const realtimeLabel = (v: string) => `${v[0]!.toUpperCase()}${v.slice(1)}${v === DEFAULT_REALTIME_VOICE ? ' (default)' : ''}`;

/** Speaks a sample line in the voice chosen: the Mac's for Speech, OpenAI's for Realtime. A second
    press stops it. */
function PreviewButton({ bridge, settings, hasKey }: { bridge: VoiceBridge; settings: Settings; hasKey: boolean }) {
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopRef.current?.(), []);
  const realtime = settings.mode === 'realtime';
  const stop = () => { stopRef.current?.(); stopRef.current = null; setState('idle'); };
  const play = async () => {
    setError(null);
    if (!realtime) {
      if (typeof speechSynthesis === 'undefined') return;
      const { voice, rate, pitch } = speakingVoice(settings.speechVoice, navigator.language || 'en-GB');
      const u = new SpeechSynthesisUtterance(PREVIEW_LINE);
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? navigator.language;
      u.rate = rate;
      u.pitch = pitch;
      u.onend = u.onerror = () => { stopRef.current = null; setState('idle'); };
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
      stopRef.current = () => speechSynthesis.cancel();
      setState('playing');
      return;
    }
    setState('loading');
    try {
      const url = await bridge.previewVoice(realtimeVoiceOf(settings), PREVIEW_LINE);
      const audio = new Audio(url);
      audio.onended = () => { stopRef.current = null; setState('idle'); };
      stopRef.current = () => { audio.pause(); };
      setState('playing');
      await audio.play();
    } catch (err) {
      stopRef.current = null;
      setState('idle');
      setError(errorText(err));
    }
  };
  return (<>
    <button type="button" className="t-btn outline voice-preview" data-testid="voice-preview" disabled={state === 'loading' || (realtime && !hasKey)}
      title={realtime && !hasKey ? 'Add a key to hear the realtime voices' : 'Hear a sample line in this voice'}
      onClick={() => (state === 'playing' ? stop() : void play())}>
      {state === 'loading' ? 'Loading…' : state === 'playing' ? 'Stop' : 'Preview'}
    </button>
    {error && <p className="pf-error" role="alert">{error}</p>}
  </>);
}

function Switch({ id, on, onChange }: { id: string; on: boolean; onChange(on: boolean): void }) {
  return (
    <button type="button" role="switch" className={`pf-switch${on ? ' is-on' : ''}`} aria-checked={on} aria-labelledby={id} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

export function VoiceSettings() {
  const bridge = typeof window !== 'undefined' ? window.canvasVoice : undefined;
  const settings = useVoiceSettings();
  const voices = useSystemVoices();
  const hint = betterVoiceHint(voices);
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [key, setKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void bridge?.status().then(setStatus).catch(() => {}); }, [bridge]);
  if (!bridge) return null;

  const saveKey = async (value: string | null) => {
    setSaving(true);
    setError(null);
    try {
      await bridge.setKey(value);
      setKey('');
      setStatus(await bridge.status());
    } catch (err) { setError(errorText(err)); }
    finally { setSaving(false); }
  };
  const realtime = settings.mode === 'realtime';

  return (<>
    <form className="pf-setting voice-settings" aria-label="Voice call settings" data-testid="voice-settings"
      onSubmit={(e) => { e.preventDefault(); if (key.trim()) void saveKey(key.trim()); }}>
      <div className="agent-settings-row">
        <div>
          <h3 className="pf-setting-name">Voice</h3>
          <p className="pf-quiet">Talk to the canvas agent from the microphone in its panel, or ⇧⌘J. {status?.listener === false && !realtime ? 'On-device listening needs the installed app; until then, type in the call.' : ''}</p>
        </div>
        <Picker label="Voice mode" value={settings.mode} options={MODES} disabled={saving} push
          onChange={(id) => saveVoiceSettings({ mode: id === 'realtime' ? 'realtime' : 'speech' })} />
      </div>
      {realtime ? (<>
        <label className="agent-settings-key">
          <span className="ms-label">OpenAI API key</span>
          <input type="password" aria-label="OpenAI API key for voice" value={key} autoComplete="off" spellCheck={false} disabled={saving}
            placeholder={status?.hasKey ? 'Key saved · enter a replacement' : 'Paste API key (sk-…)'} onChange={(e) => setKey(e.target.value)} />
          <span className="pf-quiet">Stored in macOS Keychain. Each call gets a short-lived key minted from it; the page never sees this one. Calls are billed to your OpenAI account.</span>
        </label>
        <div className="voice-settings-actions">
          {status?.hasKey && <button type="button" className="t-btn outline" disabled={saving} onClick={() => void saveKey(null)}>Remove key</button>}
          <button type="submit" className="t-btn outline" disabled={saving || !key.trim()}>{saving ? 'Saving…' : 'Save key'}</button>
        </div>
        {!status?.hasKey && <p className="pf-quiet">Without a key, calls use Speech.</p>}
        <div className="agent-settings-row voice-pick">
          <span className="pf-setting-name">Realtime voice</span>
          <span className="voice-pick-controls">
            <PreviewButton bridge={bridge} settings={settings} hasKey={status?.hasKey === true} />
            <Picker label="Realtime voice" value={realtimeVoiceOf(settings)} options={REALTIME_VOICES.map((v) => ({ id: v, label: realtimeLabel(v) }))} disabled={false} push
              onChange={(id) => saveVoiceSettings({ realtimeVoice: id })} />
          </span>
        </div>
      </>) : (<>
        <div className="agent-settings-row voice-pick">
          <span className="pf-setting-name">Speaking voice</span>
          <span className="voice-pick-controls">
            <PreviewButton bridge={bridge} settings={settings} hasKey={status?.hasKey === true} />
            <Picker label="Speaking voice" value={settings.speechVoice} options={speechOptions(voices)} disabled={false} push
              onChange={(id) => saveVoiceSettings({ speechVoice: id })} />
          </span>
        </div>
        {hint && !settings.speechVoice && (
          <p className="pf-quiet voice-hint" data-testid="voice-hint">
            A finer British voice can be downloaded: System Settings → Accessibility → Spoken Content → System voice → Manage Voices → English (United Kingdom) → {hint}. It is used here once installed.
          </p>
        )}
      </>)}
      {error && <p className="pf-error" role="alert">{error}</p>}
    </form>
    <div className="pf-setting pf-appearance">
      <div>
        <span className="pf-setting-name" id="pf-call-look">Call look</span>
        <span className="pf-quiet">The avatar in the call and in the globe button.</span>
      </div>
      <span className="ns-seg" role="radiogroup" aria-labelledby="pf-call-look">
        {(Object.keys(LOOKS) as CallStyle[]).map((value) => (
          <label key={value} className={`ns-seg-btn${value === settings.style ? ' is-on' : ''}`}>
            <input type="radio" name="call-look" value={value} checked={settings.style === value} onChange={() => saveVoiceSettings({ style: value })} />
            {LOOKS[value]}
          </label>
        ))}
      </span>
    </div>
    <div className="pf-setting">
      <div>
        <span className="pf-setting-name" id="pf-director">Follow the talk with a small model</span>
        <span className="pf-quiet">Names are matched on the canvas as they are said; this also asks a small fast Claude model what is being talked about.</span>
      </div>
      <Switch id="pf-director" on={settings.directorModel} onChange={(on) => saveVoiceSettings({ directorModel: on })} />
    </div>
    <div className="pf-setting voice-dev">
      <div>
        <span className="pf-setting-name" id="pf-call-log">Developer: call tool log</span>
        <span className="pf-quiet">Show each call's tool calls in the call. Every call's record is kept on this Mac either way.</span>
      </div>
      <button type="button" className="t-btn outline" onClick={() => void bridge.revealLogs()}>Open call logs</button>
      <Switch id="pf-call-log" on={settings.toolLog} onChange={(on) => saveVoiceSettings({ toolLog: on })} />
    </div>
  </>);
}
