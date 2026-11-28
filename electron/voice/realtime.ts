// The realtime call's key, as voicestage mints it: the long-lived OpenAI key stays in the main
// process (read from the Keychain only here), a short-lived one is minted for each call with the
// instructions and tools baked in, and the page's WebRTC offer is traded for the model's answer
// here too, so the page never holds either key.
//
// Adapted from voicestage by snek-git, used with permission (voicestage/llm.py mint_realtime and
// web/js/realtime.js prewarm). See NOTICE.
import type { RealtimeOptions, VoiceTool } from '../../shared/voice.ts';
export { REALTIME_VOICES } from '../../shared/voice.ts';

export const DEFAULT_REALTIME_MODEL = 'gpt-realtime-2.1';
/** Tried when the default is not offered to this key. */
export const FALLBACK_REALTIME_MODEL = 'gpt-realtime';

/** Someone waits on the call button: a stuck request must not hold it for minutes. */
const MINT_TIMEOUT_MS = 10_000;
/** The Preview's speech model, which speaks in the realtime voices. */
export const PREVIEW_MODEL = 'gpt-4o-mini-tts';
const MAX_PREVIEW_CHARS = 400;

/** A key minted when the pointer reached the call button is used within this window. */
export const PREWARM_MAX_AGE_MS = 60_000;

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string>; arrayBuffer?(): Promise<ArrayBuffer> }>;

export interface RealtimeDeps {
  readKey(): Promise<string>;
  instructions(): string;
  /** How the voice speaks, for the Preview (the call's manner). */
  manner?: string;
  tools(): VoiceTool[];
  fetch?: Fetch;
  host?: string;
  model?: string;
  now?: () => number;
}

export interface Minted { key: string; at: number; fields: string }

function errorText(body: string): string {
  try {
    const v = JSON.parse(body) as { error?: { message?: string } | string };
    return typeof v.error === 'string' ? v.error : v.error?.message ?? body.slice(0, 200);
  } catch {
    return body.slice(0, 200);
  }
}

/** The session a call's key is minted for. */
export function sessionConfig(model: string, deps: Pick<RealtimeDeps, 'instructions' | 'tools'>, options: RealtimeOptions): Record<string, unknown> {
  const session: Record<string, unknown> = {
    type: 'realtime',
    model,
    instructions: deps.instructions(),
    // The page runs the tools; `write` is the page's own flag, not the API's.
    tools: deps.tools().map(({ write: _w, ...t }) => t),
    tool_choice: 'auto',
    audio: {
      input: {
        // A laptop microphone is far from the mouth.
        noise_reduction: { type: 'far_field' },
        transcription: { model: 'gpt-4o-mini-transcribe' },
        // Medium lets the owner pause mid-sentence without losing the turn.
        turn_detection: { type: 'semantic_vad', eagerness: 'medium' },
      },
      // Unhurried: the butler's pace (prompt.ts VOICE_MANNER).
      output: { voice: options.voice, speed: 1 },
    },
  };
  if (model.startsWith('gpt-realtime-2')) session.reasoning = { effort: 'low' };
  return session;
}

export function createRealtime(deps: RealtimeDeps) {
  const host = deps.host ?? 'api.openai.com';
  const doFetch: Fetch = deps.fetch ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? Date.now;
  let prewarmed: { at: number; fields: string; key: Promise<string> } | null = null;

  const post = async (url: string, key: string, body: string, type: string) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), MINT_TIMEOUT_MS);
    try {
      return await doFetch(url, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': type }, body, signal: ctl.signal });
    } finally {
      clearTimeout(timer);
    }
  };

  async function mint(options: RealtimeOptions): Promise<string> {
    let secret: string;
    try {
      secret = await deps.readKey();
    } catch {
      throw new Error('There is no OpenAI key for realtime calls. Add one in Settings → Voice, or use speech mode.');
    }
    const tryModel = async (model: string, reasoning: boolean) => {
      const session = sessionConfig(model, deps, options);
      if (!reasoning) delete session.reasoning;
      return post(`https://${host}/v1/realtime/client_secrets`, secret, JSON.stringify({ session }), 'application/json');
    };
    const model = deps.model ?? DEFAULT_REALTIME_MODEL;
    let res = await tryModel(model, true);
    let body = await res.text();
    if (res.status === 400 && /reasoning/i.test(body)) { res = await tryModel(model, false); body = await res.text(); }
    if (!res.ok && !deps.model && /model/i.test(body)) { res = await tryModel(FALLBACK_REALTIME_MODEL, false); body = await res.text(); }
    if (!res.ok) throw new Error(`The voice call could not start (${res.status}): ${errorText(body)}`);
    const value = (JSON.parse(body) as { value?: string }).value;
    if (!value) throw new Error('The voice call could not start: no session key came back.');
    return value;
  }

  const fieldsOf = (options: RealtimeOptions) => JSON.stringify([options.voice, deps.instructions(), deps.tools().map((t) => t.name)]);

  return {
    /** Mints ahead of the click; a second prewarm within half the window does nothing. */
    prewarm(options: RealtimeOptions): void {
      if (prewarmed && now() - prewarmed.at < PREWARM_MAX_AGE_MS / 2) return;
      const key = mint(options);
      key.catch(() => { prewarmed = null; });
      prewarmed = { at: now(), fields: fieldsOf(options), key };
    },
    /** The prewarmed key when it is fresh and minted for the same session, else a new one. */
    takeKey(options: RealtimeOptions): Promise<string> {
      const ready = prewarmed;
      prewarmed = null;
      return ready && now() - ready.at < PREWARM_MAX_AGE_MS && ready.fields === fieldsOf(options) ? ready.key : mint(options);
    },
    /** Settings → Voice's Preview: `text` in `voice`, spoken in the call's manner, as an MP3 data URL. */
    async preview(voice: string, text: string): Promise<string> {
      let secret: string;
      try {
        secret = await deps.readKey();
      } catch {
        throw new Error('Add an OpenAI key above to hear the realtime voices.');
      }
      const body = JSON.stringify({ model: PREVIEW_MODEL, voice, input: text.slice(0, MAX_PREVIEW_CHARS), instructions: deps.manner ?? '', response_format: 'mp3' });
      const res = await post(`https://${host}/v1/audio/speech`, secret, body, 'application/json');
      if (!res.ok) throw new Error(`The preview could not play (${res.status}): ${errorText(await res.text())}`);
      const bytes = res.arrayBuffer ? Buffer.from(await res.arrayBuffer()) : Buffer.from(await res.text(), 'binary');
      return `data:audio/mpeg;base64,${bytes.toString('base64')}`;
    },
    /** Trades the page's offer for the model's answer, with the call's short-lived key. */
    async connect(offerSdp: string, options: RealtimeOptions): Promise<string> {
      const key = await this.takeKey(options);
      const res = await post(`https://${host}/v1/realtime/calls`, key, offerSdp, 'application/sdp');
      const body = await res.text();
      if (!res.ok) throw new Error(`The voice connection failed (${res.status}): ${errorText(body)}`);
      return body;
    },
  };
}
