// Settings → Voice: how a call with the canvas agent talks. Three engines: the local neural voices
// (the default: Kokoro, downloaded once and run on this Mac, shared/neuralVoices.ts), the Mac's own
// voices, or OpenAI's realtime voices with a key kept in the Keychain by the main process (the
// page sends the key once to be saved and only ever learns whether there is one). The first two
// listen with the Mac's on-device recognition.
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { DEFAULT_REALTIME_VOICE, REALTIME_VOICES, type VoiceBridge, type VoiceStatus } from '../../../shared/voice.ts';
import { Picker } from '../chat/Composer.tsx';
import { errorText } from '../preview/BrowserTab.tsx';
import { realtimeVoiceOf, saveVoiceSettings, useVoiceSettings, type CallStyle, type VoiceSettings as Settings } from '../voice/settings.ts';
import { speakingVoice } from '../voice/speech.ts';
import { betterVoiceHint, butlerVoice, isNovelty, PREVIEW_LINE } from '../voice/voices.ts';
import { stopNeural } from '../voice/neuralSpeaker.ts';
import waveforms from '../voice/samples/waveforms.json' with { type: 'json' };
import { NEURAL_VOICES, SPEED_MAX, SPEED_MIN, type NeuralStatus, type NeuralVoiceId } from '../../../shared/neuralVoices.ts';
import { Group, Row, Switch } from './rows.tsx';

type Engine = 'neural' | 'system' | 'realtime';
const ENGINES: { id: Engine; label: string }[] = [
  { id: 'neural', label: 'Local neural' }, { id: 'system', label: 'Mac system' }, { id: 'realtime', label: 'OpenAI realtime' },
];
const ENGINE_HINTS: Record<Engine, string> = {
  neural: 'Natural voices that run on this Mac; nothing you hear is sent anywhere. The Mac’s voice stands in until they are downloaded.',
  system: 'The Mac’s own voices. Nothing to download.',
  realtime: 'OpenAI’s realtime voices, with your key.',
};
const engineOf = (s: Settings): Engine => (s.mode === 'realtime' ? 'realtime' : s.speechEngine);
const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;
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
  const usable = voices.filter((v) => !isNovelty(v));
  const mine = usable.filter((v) => v.lang.startsWith(lang));
  const butler = lang === 'en' ? butlerVoice(voices) : null;
  return [{ id: '', label: butler ? `Automatic · ${butler.name}` : 'System voice' }, ...(mine.length ? mine : usable).map((v) => ({ id: v.name, label: `${v.name} (${v.lang})` }))];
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
      u.rate = rate * settings.speed;
      u.pitch = pitch;
      u.volume = settings.volume;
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

/** The local voices' download state, kept current by the main process's pushes. */
function useNeuralStatus(bridge: VoiceBridge | undefined): NeuralStatus | null {
  const [status, setStatus] = useState<NeuralStatus | null>(null);
  useEffect(() => {
    if (!bridge?.neuralStatus) return;
    let live = true;
    void bridge.neuralStatus().then((s) => { if (live) setStatus(s); }).catch(() => {});
    const off = bridge.onNeural((s) => setStatus(s));
    return () => { live = false; off(); };
  }, [bridge]);
  return status;
}

/** Each bundled recording is the preview line at normal speed in the actual local voice. */
function NeuralVoices({ settings }: { settings: Settings }) {
  const player = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState<NeuralVoiceId | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => { player.current?.pause(); player.current = null; }, []);
  useEffect(() => {
    if (player.current) {
      player.current.volume = settings.volume;
      player.current.playbackRate = settings.speed;
    }
  }, [settings.volume, settings.speed]);
  const play = async (id: NeuralVoiceId) => {
    player.current?.pause();
    player.current = null;
    setPlaying(null);
    setProgress(0);
    setError(null);
    if (playing === id) return;
    stopNeural();
    const audio = new Audio(new URL(`../voice/samples/${id}.ogg`, import.meta.url).href);
    player.current = audio;
    audio.volume = settings.volume;
    audio.playbackRate = settings.speed;
    setPlaying(id);
    audio.ontimeupdate = () => {
      if (player.current === audio && audio.duration > 0) setProgress(audio.currentTime / audio.duration);
    };
    const finish = () => {
      if (player.current === audio) { player.current = null; setPlaying(null); setProgress(0); }
    };
    audio.onended = finish;
    audio.onerror = () => {
      if (player.current === audio) { finish(); setError('This voice preview could not be played.'); }
    };
    try { await audio.play(); }
    catch (err) { if (player.current === audio) { finish(); setError(errorText(err)); } }
  };
  return (
    <div className="pf-setting is-stacked voice-cards-row">
      <div className="pf-setting-text">
        <span className="pf-setting-name" id="voice-local">Local voice</span>
        {error && <span className="pf-error voice-cards-error" role="alert">{error}</span>}
      </div>
      <div className="voice-cards" role="radiogroup" aria-labelledby="voice-local" data-testid="voice-cards">
        {NEURAL_VOICES.map((v) => {
          const on = settings.neuralVoice === v.id;
          const previewLabel = playing === v.id ? `Stop preview of ${v.name}` : `Preview ${v.name}`;
          return (
            <div key={v.id} className={`voice-card${on ? ' is-on' : ''}`}>
              <label className="voice-card-pick">
                <input type="radio" name="local-neural-voice" checked={on} onChange={() => saveVoiceSettings({ neuralVoice: v.id })} />
                <svg className="voice-choice-check" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="m3 8 3.2 3.2L13 4.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="voice-card-text">
                  <span className="voice-card-name">{v.name}</span>
                  <span className="pf-quiet">{v.description}</span>
                </span>
              </label>
              <button type="button" className="voice-card-preview" aria-label={previewLabel} title={previewLabel}
                data-testid={`voice-preview-${v.id}`} onClick={() => void play(v.id)}>
                <span className="voice-play-icon">
                  <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
                    {playing === v.id ? <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" /> : <path d="M4.5 2.5 13 8l-8.5 5.5z" />}
                  </svg>
                </span>
                <svg className="voice-wave" viewBox="0 0 180 24" preserveAspectRatio="none" aria-hidden="true">
                  {waveforms[v.id].peaks.map((peak, i) => {
                    const height = Math.max(2, peak * 0.22);
                    return <rect key={i} className={playing === v.id && i / waveforms[v.id].peaks.length < progress ? 'played' : undefined}
                      x={i * 3} y={(24 - height) / 2} width="2" height={height} rx="1" />;
                  })}
                </svg>
                <span className="voice-duration" aria-hidden="true">0:{String(Math.round(waveforms[v.id].duration / settings.speed)).padStart(2, '0')}</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Whether the local voices are here: their size, the download's progress, and removing them. */
function NeuralDownload({ bridge, status }: { bridge: VoiceBridge; status: NeuralStatus | null }) {
  const [busy, setBusy] = useState(false);
  const state = status?.state ?? 'absent';
  const total = status?.total ?? 0;
  const pct = total ? Math.floor((100 * (status?.received ?? 0)) / total) : 0;
  const run = async (fn: () => Promise<NeuralStatus>) => { setBusy(true); try { await fn(); } catch { /* the status says */ } finally { setBusy(false); } };
  const hint = state === 'ready' ? `${mb(total)} on this Mac. They load when a voice is needed and let go after a few quiet minutes.`
    : state === 'downloading' ? `Downloading · ${pct}% of ${mb(total)}`
    : state === 'unavailable' ? (status?.error ?? 'Not available on this Mac.')
    : state === 'error' ? `${status?.error ?? 'The download failed.'} It picks up where it stopped.`
    : `Not downloaded yet · ${mb(total)}. They download by themselves the first time a call needs them.`;
  return (
    <Row id="voice-download" name="Downloaded voices" className="voice-download" hint={<span data-testid="voice-download-status">{hint}</span>}>
      <span className="pf-controls">
        {state === 'downloading' && (
          <span className="voice-progress" role="progressbar" aria-labelledby="voice-download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <i style={{ width: `${pct}%` }} />
          </span>
        )}
        {state === 'ready' && <button type="button" className="t-btn outline" disabled={busy} onClick={() => { stopNeural(); void run(() => bridge.neuralRemove()); }}>Remove downloaded voices</button>}
        {(state === 'absent' || state === 'error') && <button type="button" className="t-btn outline" disabled={busy} onClick={() => void run(() => bridge.neuralDownload())}>{state === 'error' ? 'Try again' : 'Download'}</button>}
      </span>
    </Row>
  );
}

/** A slider with its value beside it. */
function Slider({ id, label, min, max, step, value, format, onChange }: { id: string; label: string; min: number; max: number; step: number; value: number; format(v: number): string; onChange(v: number): void }) {
  return (
    <span className="pf-controls voice-slider">
      <input type="range" aria-label={label} aria-valuetext={format(value)} min={min} max={max} step={step} value={value}
        style={{ '--range-fill': `${100 * (value - min) / (max - min)}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))} />
      <output id={`${id}-value`} className="voice-slider-value">{format(value)}</output>
    </span>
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
  const neural = useNeuralStatus(bridge);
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
  const engine = engineOf(settings);
  const pickEngine = (id: string) => {
    if (id === 'realtime') saveVoiceSettings({ mode: 'realtime' });
    else {
      saveVoiceSettings({ mode: 'speech', speechEngine: id === 'system' ? 'system' : 'neural' });
      // Picking the local voices is their first use: they start downloading.
      if (id === 'neural' && neural?.state === 'absent') void bridge.neuralDownload().catch(() => {});
    }
  };

  return (
    <Group title="Voice" titleId="voice-title" hint={<>Talk to the canvas agent from the microphone in its panel, or ⇧⌘J.{status?.listener === false && !realtime ? ' On-device listening needs the installed app; until then, type in the call.' : ''}</>}>
      <form className="voice-settings" aria-label="Voice call settings" data-testid="voice-settings"
        onSubmit={(e) => { e.preventDefault(); if (key.trim()) void saveKey(key.trim()); }}>
        <Row id="voice-engine" name="Voice engine" hint={ENGINE_HINTS[engine]}>
          <Picker label="Voice engine" value={engine} options={ENGINES} disabled={saving} push onChange={pickEngine} />
        </Row>
        {realtime ? (<>
          <div className="pf-setting is-stacked">
            <label className="pf-setting-text" htmlFor="voice-key">
              <span className="pf-setting-name">OpenAI API key</span>
              <span className="pf-quiet">Stored in macOS Keychain. Each call gets a short-lived key minted from it; the page never sees this one. Calls are billed to your OpenAI account.{!status?.hasKey && ' Without a key, calls use Speech.'}</span>
            </label>
            <span className="pf-field-line voice-settings-actions">
              <input id="voice-key" className="pf-input" type="password" aria-label="OpenAI API key for voice" value={key} autoComplete="off" spellCheck={false} disabled={saving}
                placeholder={status?.hasKey ? 'Key saved · enter a replacement' : 'Paste API key (sk-…)'} onChange={(e) => setKey(e.target.value)} />
              {status?.hasKey && <button type="button" className="t-btn outline" disabled={saving} onClick={() => void saveKey(null)}>Remove key</button>}
              <button type="submit" className="t-btn outline" disabled={saving || !key.trim()}>{saving ? 'Saving…' : 'Save key'}</button>
            </span>
          </div>
          <Row id="voice-realtime" name="Realtime voice" className="voice-pick">
            <span className="pf-controls voice-pick-controls">
              <PreviewButton bridge={bridge} settings={settings} hasKey={status?.hasKey === true} />
              <Picker label="Realtime voice" value={realtimeVoiceOf(settings)} options={REALTIME_VOICES.map((v) => ({ id: v, label: realtimeLabel(v) }))} disabled={false} push
                onChange={(id) => saveVoiceSettings({ realtimeVoice: id })} />
            </span>
          </Row>
        </>) : engine === 'neural' ? (<>
          <NeuralVoices settings={settings} />
          <NeuralDownload bridge={bridge} status={neural} />
        </>) : (
          <Row id="voice-speaking" name="Speaking voice" className="voice-pick"
            hint={hint && !settings.speechVoice ? (
              <span className="voice-hint" data-testid="voice-hint">
                A finer British voice can be downloaded: System Settings → Accessibility → Spoken Content → System voice → Manage Voices → English (United Kingdom) → {hint}. It is used here once installed.
              </span>
            ) : undefined}>
            <span className="pf-controls voice-pick-controls">
              <PreviewButton bridge={bridge} settings={settings} hasKey={status?.hasKey === true} />
              <Picker label="Speaking voice" value={settings.speechVoice} options={speechOptions(voices)} disabled={false} push
                onChange={(id) => saveVoiceSettings({ speechVoice: id })} />
            </span>
          </Row>
        )}
        {!realtime && (<>
          <Row id="voice-speed" name="Speed" hint={engine === 'neural' ? 'The voice’s own pace control.' : 'The Mac voice’s own rate.'}>
            <Slider id="voice-speed" label="Speed" min={SPEED_MIN} max={SPEED_MAX} step={0.05} value={settings.speed} format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => saveVoiceSettings({ speed: v })} />
          </Row>
          <Row id="voice-volume" name="Volume">
            <Slider id="voice-volume" label="Volume" min={0} max={1} step={0.05} value={settings.volume} format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => saveVoiceSettings({ volume: v })} />
          </Row>
        </>)}
        {error && <p className="pf-error pf-row-error" role="alert">{error}</p>}
      </form>
      <div className="pf-setting pf-appearance">
        <div className="pf-setting-text">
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
      <Row id="pf-director" name="Follow the talk with a small model" hint="Names are matched on the canvas as they are said; this also asks a small fast Claude model what is being talked about.">
        <Switch labelledBy="pf-director" on={settings.directorModel} onChange={(on) => saveVoiceSettings({ directorModel: on })} />
      </Row>
      <Row id="pf-call-log" name="Developer: call tool log" className="voice-dev" hint="Show each call's tool calls in the call. Every call's record is kept on this Mac either way.">
        <span className="pf-controls">
          <button type="button" className="t-btn outline" onClick={() => void bridge.revealLogs()}>Open call logs</button>
          <Switch labelledBy="pf-call-log" on={settings.toolLog} onChange={(on) => saveVoiceSettings({ toolLog: on })} />
        </span>
      </Row>
    </Group>
  );
}
