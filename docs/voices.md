# Local voices

A Speech call's replies are spoken by a neural text-to-speech model that runs on this Mac:
nothing said is sent anywhere, and no key is needed. Settings → General → Voice offers three
engines: **Local neural** (the default), **Mac system** (macOS's own voices), and **OpenAI
realtime** (with a key, as before). This page records which engine runs locally, why, where
its files come from and under which licences, and how the four voices were chosen.

## The engine: Kokoro-82M on ONNX Runtime

| Candidate | Licence | Size | Verdict |
|---|---|---|---|
| **Kokoro-82M v1.0** (hexgrad) | Apache-2.0 (model, voices, misaki G2P) | 92 MB (8-bit ONNX) | **Chosen.** Best quality for its size among permissive models, British and American voices, fast on the CPU |
| Piper | MIT (engine); voices vary | 20–60 MB per voice | Older VITS voices, audibly more robotic; its phonemizer is espeak-ng (GPL-3.0) |
| Chatterbox (Resemble AI) | MIT | 0.5B parameters, PyTorch | Very natural, but needs a Python/PyTorch runtime and is several times slower; no small ONNX build |
| Orpheus | Apache-2.0 | 3B parameters (Llama-based) | Too large and slow for a reply that should start in a few hundred milliseconds |
| Sesame CSM-1B | Apache-2.0, Llama 3.2 backbone under Meta's licence | 1B parameters | Licence mix and size rule it out for a bundled helper |

How Kokoro runs here:

- **Runtime:** `onnxruntime-node` (MIT). Its Apple silicon build ships in the app (about 87 MB
  unpacked; the other platforms' builds are left out, electron-builder.yml). No Python.
- **Where:** an Electron utility process (`electron/voice/neural/worker.ts`). The main process
  and the page never block on synthesis. The helper starts the first time a voice is needed and
  is stopped after three quiet minutes (`IDLE_MS`), which gives its memory back.
- **One request at a time:** the helper makes pieces in order, and the page plays one reply at a
  time, so no two utterances ever overlap. The microphone pauses while the voice speaks, as it
  did before.
- **Streaming by sentence:** `speechChunks` (shared/neuralVoices.ts) cuts a reply into pieces.
  The first runs to at least 24 characters (Kokoro sounds thin on very short inputs), so speech
  starts after one short piece is made. Each later piece gathers sentences to about 140 characters
  and is made while the one before plays.
- **Model:** `model_quantized.onnx`, the 8-bit build. It was the fastest of the 8-bit, fp16 and
  fp32 builds on this Mac's CPU: about 0.15 s per second of speech under heavy load, against
  0.3 s or more for the others. CoreML was slower than the CPU for this model.
- **Pronunciation:** `electron/voice/neural/g2p.ts` ports the parts of misaki's English G2P
  (Apache-2.0) that matter for an assistant's replies:
  - its gold and silver lexicons;
  - its special cases for *a*, *the*, *to* and *I*;
  - stress, and the -s/-ed/-ing rules;
  - numbers, money and times as words (`numbers.ts`).

  Unknown words get a compound or suffix split, short capitals are spelled out ("API"), and the
  last resort reads the spelling by rule. No espeak-ng, so nothing GPL.

## Downloading

On first use (a call, picking Local neural, or the Download button), the app fetches
these files into `~/Library/Application Support/Agent canvas/voices/`, about 107 MB in all:

| File | From | Licence | SHA-256 |
|---|---|---|---|
| `kokoro-v1.0-q8.onnx` (92.4 MB) | huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX @ `1939ad2a`, `onnx/model_quantized.onnx` | Apache-2.0 | `fbae9257…a1478` |
| `bm_george.bin`, `am_michael.bin`, `bf_emma.bin`, `af_heart.bin` (522 KB each) | the same revision, `voices/` | Apache-2.0 | in `catalog.ts` |
| `gb_gold.json`, `gb_silver.json`, `us_gold.json`, `us_silver.json` (12.6 MB) | github.com/hexgrad/misaki @ `fba12365`, `misaki/data/` | Apache-2.0 | in `catalog.ts` |

The rules the download follows:

- **Pinned:** each file is pinned to a fixed revision and checked against its SHA-256 before it
  is used. A mismatch is deleted.
- **Resumable:** a file downloads to `<name>.part`, and an interrupted download picks up where
  it stopped with an HTTP Range request. What was already there is hashed again, so the whole
  file is checked.
- **Hosts:** only Hugging Face (and its CDN) and raw.githubusercontent.com are fetched from.
- **Data only:** the files are data. Nothing downloaded is executed.
- **Never shipped:** no model file is in the app bundle or in git.
- **Status:** Settings shows the size, the progress, and **Remove downloaded voices**.

Until the files are in place, or if the model fails, the call speaks with the Mac's own voice.
That is the best installed British man, otherwise any Englishman, and never a novelty voice
(Eddy, Rocko, Grandpa, Reed, Fred, Zarvox…) or a pitch-shifted one. A local voice that fails
part-way through a reply hands the rest of the reply to the Mac voice. The demo and the e2e runs
download nothing.

## The four voices, and how they were chosen

There was no listening session, so the choice rests on two kinds of evidence:

- **The Kokoro authors' grades.** VOICES.md (huggingface.co/hexgrad/Kokoro-82M) grades each
  voice for the quality and quantity of its training audio.
- **Measurements of each candidate.** The test line was synthesized in each candidate voice
  through the same pipeline and measured:
  - median pitch and its spread (autocorrelation F0), for calm against lively;
  - spectral centroid, for dark/warm against bright;
  - duration, for pace;
  - peak level, for clipping.

| Settings name | Kokoro voice | Grade | F0 median / spread | Centroid | Why |
|---|---|---|---|---|---|
| **Butler** (default) | `bm_george` | C, the best-graded British man | 145 Hz / 32 | 2.2 kHz | The darkest and steadiest of the British men, and the slowest delivery: unhurried. `bm_fable` is bright (4.1 kHz); `bm_lewis` and `bm_daniel` are graded D |
| **Warm** | `am_michael` | C+ | 123 Hz / 28 | 2.7 kHz | Low and steady with a mid timbre. `am_fenrir` (also C+) clips (peak 1.0) and swings widely in pitch; `am_puck` is brighter |
| **Clear** | `bf_emma` | B−, the most training audio (10+ hours) of the British voices | 179 Hz / 29 | 3.3 kHz | Steady and articulate, with an English accent |
| **Natural** | `af_heart` | A, Kokoro's flagship voice | 195 Hz / 48 | 3.3 kHz | The best-graded voice, and the most natural pitch movement |

## Measured in the app

Measured on an Apple M3 Max, under a load average of about 15 from other work. The model was
warm unless noted. The first piece of "Certainly. Three sessions need you; shall I open the
first?" was timed from the page's request to the audio being in hand.

| | Butler | Warm | Clear | Natural |
|---|---|---|---|---|
| First audio (ms) | 303 | 288 | 277 | 253 |
| Whole line made (ms) | 537 | 511 | 502 | 442 |
| Audio (s) | 5.25 | 5.10 | 5.00 | 4.45 |
| Helper CPU (CPU-seconds for the line) | 2.0 | 1.9 | 1.9 | 1.7 |

- **First reply of a session:** the model's first load added about 0.8 s, for 1.1 s in all. A
  call warms the model and the voice when it starts, so its first reply does not wait for this.
- **Memory:** the helper holds about 430–510 MB while loaded (the model, ONNX Runtime's arena,
  and both lexicons), and gives it all back after three quiet minutes.
- **Threads:** synthesis uses at most four threads (half the cores, at most four), so the UI
  stays smooth.

## Settings

- **Voice engine:** Local neural, Mac system, or OpenAI realtime.
- **Local voice:** four cards. Pick one, or press **Preview** to hear "Good evening. The canvas
  is in order…". Each preview plays a bundled recording of its Kokoro voice. Its waveform shows the recording’s amplitude and playback position. Calls download the synthesis model when needed.
- **Speed** (0.8–1.3×): Kokoro's own `speed` input, or the Mac voice's own rate. The bundled previews follow the chosen playback rate.
- **Volume:** 0–100%.
- **No pitch or expressiveness slider:** Kokoro has no native control for either, and
  DSP pitch-shifting is not used.
