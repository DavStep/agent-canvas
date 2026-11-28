// One realtime voice call: the microphone and the speaker connected to OpenAI's realtime model
// over WebRTC. The main process mints the call's short-lived key and trades the offer for the
// answer (electron/voice/realtime.ts), so the page never holds a key. Tool calls arrive on the
// data channel and run in the page (call.ts).
//
// Adapted from voicestage by snek-git, used with permission (web/js/realtime.js). See NOTICE.
import { meterStream } from './micLevel.ts';
import type { RealtimeOptions, VoiceBridge } from '../../../shared/voice.ts';
import type { LineHandlers, VoiceLine } from './line.ts';
import { heardLine } from './heardLine.ts';

/** The voice speaks at about this many characters a second (speed 1.05). Its transcript arrives
    far ahead of the audio, so captions and the director release it at this pace. */
export const SPOKEN_CHARS_PER_SECOND = 15.5;
const PACE_TICK_MS = 100;
/** After a response ends with no audio playing, wait this long for its audio before treating it as heard. */
const AUDIO_START_GRACE_MS = 1500;

interface RealtimeEvent {
  type: string;
  delta?: string;
  transcript?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  response?: { status?: string; output?: { type: string; call_id?: string; name?: string }[] };
  error?: { message?: string };
}

/** `listenLang`: the on-device listener's language, when this Mac has it, so the owner's words
    show while they speak (heardLine.ts); null leaves them to realtime's transcript. */
export async function startRealtime(bridge: VoiceBridge, handlers: LineHandlers, context: string, greeting: string, options: RealtimeOptions & { silentTools: readonly string[] },
  listenLang: string | null = null): Promise<VoiceLine> {
  handlers.onPhase('connecting');
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  // The microphone and the offer do not wait for each other; the key is minted in main meanwhile.
  // Echo cancellation keeps the voice from hearing itself and answering its own words.
  const micPromise = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    .then((m) => { handlers.onStep?.('mic', elapsed()); return m; });
  const pc = new RTCPeerConnection();
  const audioOut = new Audio();
  audioOut.autoplay = true;
  pc.ontrack = (e) => { audioOut.srcObject = e.streams[0] ?? new MediaStream([e.track]); };
  const audio = pc.addTransceiver('audio', { direction: 'sendrecv' });
  const dc = pc.createDataChannel('oai-events');
  let mic: MediaStream | null = null;
  let stopMeter = () => {};

  try {
    await pc.setLocalDescription(await pc.createOffer());
    const [stream, answer] = await Promise.all([micPromise, bridge.connect(pc.localDescription!.sdp, options)]);
    mic = stream;
    handlers.onStep?.('key', elapsed());
    await audio.sender.replaceTrack(mic.getAudioTracks()[0] ?? null);
    await pc.setRemoteDescription({ type: 'answer', sdp: answer });
    handlers.onStep?.('line', elapsed());
    stopMeter = meterStream(mic);
  } catch (e) {
    // A failed start must not leave the microphone on.
    (mic ?? await micPromise.catch(() => null))?.getTracks().forEach((t) => t.stop());
    pc.close();
    throw e;
  }

  const send = (event: Record<string, unknown>) => {
    handlers.onEvent?.('out', event);
    if (dc.readyState === 'open') dc.send(JSON.stringify(event));
  };
  let said = '';
  let heard = '';
  // What the owner says, live from the on-device listener while they speak (heardLine.ts).
  const owner = heardLine(handlers.onHeard, listenLang !== null ? { bridge, lang: listenLang } : null);
  let muted = false;
  let revealed = 0;
  let audioStartedAt = 0;
  let pace: ReturnType<typeof setInterval> | undefined;
  const reveal = (upTo: number) => {
    // Whole words only, so a highlight never matches half a name.
    const end = upTo >= said.length ? said.length : Math.max(revealed, said.lastIndexOf(' ', upTo));
    if (end <= revealed) return;
    revealed = end;
    handlers.onSaid(said.slice(0, revealed));
  };
  const stopPacing = () => { clearInterval(pace); pace = undefined; };

  // Tool calls start as soon as their arguments arrive, but their results go back only once the
  // response that asked for them is done: a response.create sent during another is rejected.
  const running = new Map<string, Promise<string>>();
  let activeResponse = false;
  let responseRequested = false;
  const requestResponse = () => {
    if (activeResponse || responseRequested) return;
    responseRequested = true;
    send({ type: 'response.create' });
  };
  let personSpeaking = false;
  let audioPlaying = false;
  // The listener has no echo cancellation: held while the agent's voice plays, or while muted.
  const holdListener = () => owner.hold(audioPlaying || muted);
  let noteWaiting = false;
  const speakNoteIfQuiet = () => {
    if (noteWaiting && !activeResponse && !responseRequested && !personSpeaking && !audioPlaying && running.size === 0) {
      noteWaiting = false;
      requestResponse();
    }
  };
  let whenQuiet: (() => void) | null = null;
  let quietFallback: ReturnType<typeof setTimeout> | undefined;
  const runWhenQuiet = () => {
    if (!whenQuiet || audioPlaying) return;
    clearTimeout(quietFallback);
    quietFallback = undefined;
    const done = whenQuiet;
    whenQuiet = null;
    done();
  };

  const runTool = (name: string, raw: string | undefined): Promise<string> => {
    let args: Record<string, unknown>;
    try {
      args = JSON.parse(raw || '{}') as Record<string, unknown>;
    } catch {
      return Promise.resolve('The arguments were not valid JSON. Try again.');
    }
    return Promise.resolve(handlers.onTool(name, args)).catch((e: unknown) => `That did not work: ${e instanceof Error ? e.message : 'unknown error'}`);
  };

  const finishResponse = async (response: NonNullable<RealtimeEvent['response']>) => {
    const calls = (response.output ?? []).filter((item) => item.type === 'function_call' && item.call_id);
    if (calls.length === 0) return;
    // wait_for_user and end_call end the turn: their results go back, but no new response is asked.
    const silent = calls.every((c) => options.silentTools.includes(c.name ?? ''));
    const outputs = await Promise.all(calls.map((c) => running.get(c.call_id!) ?? Promise.resolve('No result.')));
    calls.forEach((c, i) => {
      running.delete(c.call_id!);
      send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: c.call_id, output: outputs[i] } });
    });
    // A cancelled response was cut off by the owner; their new turn drives what comes next.
    if (response.status !== 'cancelled' && !silent) requestResponse();
    if (running.size === 0) handlers.onPhase(activeResponse ? 'speaking' : 'listening');
  };

  const system = (text: string) => send({ type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text }] } });

  dc.onopen = () => {
    system(context);
    // The voice speaks first, so the owner knows the line is open.
    system(greeting);
    requestResponse();
    handlers.onPhase('listening');
    handlers.onConnected?.(elapsed());
  };
  dc.onclose = () => handlers.onDropped?.('The voice line closed.');
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') handlers.onDropped?.('The connection to the voice was lost.');
  };
  dc.onmessage = (message) => {
    const event = JSON.parse(String(message.data)) as RealtimeEvent;
    handlers.onEvent?.('in', event as unknown as Record<string, unknown>);
    switch (event.type) {
      case 'input_audio_buffer.speech_started':
        personSpeaking = true;
        heard = '';
        owner.speechStarted();
        handlers.onPhase('listening');
        break;
      case 'conversation.item.input_audio_transcription.delta':
        heard += event.delta ?? '';
        owner.transcript(heard, false);
        break;
      case 'conversation.item.input_audio_transcription.completed':
        heard = event.transcript ?? heard;
        owner.transcript(heard, true);
        break;
      case 'input_audio_buffer.speech_stopped':
        personSpeaking = false;
        handlers.onPhase('thinking');
        break;
      case 'response.created':
        noteWaiting = false;
        activeResponse = true;
        responseRequested = false;
        said = '';
        revealed = 0;
        handlers.onSaid('');
        break;
      case 'response.done':
        activeResponse = false;
        void finishResponse(event.response ?? {}).then(speakNoteIfQuiet);
        if (whenQuiet && !audioPlaying && !quietFallback) quietFallback = setTimeout(runWhenQuiet, AUDIO_START_GRACE_MS);
        break;
      case 'response.output_audio_transcript.delta':
        said += event.delta ?? '';
        // The director gets the words as they arrive, seconds before they are heard.
        handlers.onScript?.(said, false);
        break;
      case 'response.output_audio_transcript.done':
        handlers.onScript?.(said, true);
        break;
      case 'output_audio_buffer.started': {
        audioPlaying = true;
        holdListener();
        handlers.onPhase('speaking');
        audioStartedAt = performance.now();
        const from = revealed;
        stopPacing();
        pace = setInterval(() => reveal(from + ((performance.now() - audioStartedAt) / 1000) * SPOKEN_CHARS_PER_SECOND), PACE_TICK_MS);
        break;
      }
      case 'output_audio_buffer.stopped':
        stopPacing();
        reveal(said.length);
        audioPlaying = false;
        holdListener();
        if (running.size === 0) handlers.onPhase('listening');
        speakNoteIfQuiet();
        runWhenQuiet();
        break;
      case 'output_audio_buffer.cleared':
        stopPacing();
        audioPlaying = false;
        holdListener();
        if (running.size === 0) handlers.onPhase('listening');
        speakNoteIfQuiet();
        runWhenQuiet();
        break;
      case 'response.function_call_arguments.done':
        handlers.onPhase('acting');
        running.set(event.call_id!, runTool(event.name ?? '', event.arguments));
        break;
      case 'error':
        responseRequested = false;
        handlers.onError(event.error?.message ?? 'Voice error');
        break;
    }
  };

  return {
    kind: 'realtime',
    stop: () => {
      stopPacing();
      clearTimeout(quietFallback);
      whenQuiet = null;
      dc.onclose = null;
      pc.onconnectionstatechange = null;
      dc.close();
      pc.close();
      stopMeter();
      owner.stop();
      mic?.getTracks().forEach((t) => t.stop());
      audioOut.srcObject = null;
    },
    setMuted: (on) => {
      muted = on;
      mic?.getAudioTracks().forEach((t) => { t.enabled = !on; });
      holdListener();
    },
    ask: (text) => {
      // A typed question is the owner's turn: cut off whatever is being said, then answer it.
      if (activeResponse) {
        send({ type: 'response.cancel' });
        send({ type: 'output_audio_buffer.clear' });
        activeResponse = false;
      }
      send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
      responseRequested = false;
      requestResponse();
      handlers.onHeard(text, true);
      handlers.onPhase('thinking');
    },
    notify: (text) => {
      system(text);
      noteWaiting = true;
      speakNoteIfQuiet();
    },
    note: system,
    afterSpeech: (done) => {
      whenQuiet = done;
      if (!audioPlaying && !activeResponse) runWhenQuiet();
    },
    stopSpeaking: () => {
      if (!activeResponse && !audioPlaying) return;
      send({ type: 'response.cancel' });
      send({ type: 'output_audio_buffer.clear' });
    },
  };
}
