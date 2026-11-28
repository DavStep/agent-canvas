// Which of the Mac's voices speaks for the canvas agent in a Speech call on the Mac system engine,
// or when the local voices (shared/neuralVoices.ts) are not downloaded or fail: a refined, calm
// British man, in the manner of an English butler. The best installed en-GB male voice wins, a
// Premium or Enhanced download over the built-in one, then any Englishman's (US, Australian,
// Indian…); none, and the system picks. Never a novelty voice (Eddy, Rocko, Grandpa, Reed and
// the like), and never pitch-shifted: that voice only speaks a touch slower than the system's
// default. A voice the owner picked keeps its own delivery.
//
// Web Speech says nothing about a voice's sex, so the men are known by name: Apple's English voices.

/** What a voice offers that the choice needs (a SpeechSynthesisVoice has these). */
export interface VoiceInfo { name: string; lang: string; voiceURI?: string; localService?: boolean }

/** British men in the manner wanted, the most composed first. */
const BRITISH_BUTLERS = ['Daniel', 'Arthur', 'Oliver', 'Jamie', 'Malcolm'];
/** Men speaking another English. */
const ENGLISH_MEN = ['Alex', 'Aaron', 'Evan', 'Nathan', 'Tom', 'Lee', 'Gordon', 'Rishi', 'Aman'];
/** The Mac's novelty and character voices: never used, and not offered in Settings. */
const NOVELTY = new Set(['Albert', 'Bad News', 'Bahh', 'Bells', 'Boing', 'Bubbles', 'Cellos', 'Deranged', 'Eddy', 'Flo', 'Fred',
  'Good News', 'Grandma', 'Grandpa', 'Hysterical', 'Jester', 'Junior', 'Kathy', 'Organ', 'Pipe Organ', 'Princess', 'Ralph',
  'Reed', 'Rocko', 'Sandy', 'Shelley', 'Superstar', 'Trinoids', 'Whisper', 'Wobble', 'Zarvox']);

/** The name before any "(Enhanced)" or "(English (UK))". */
const baseName = (name: string) => name.replace(/\s*\(.*$/, '').trim();
/** How fine a download it is: Premium, Enhanced, or the built-in compact voice. */
export function voiceQuality(v: VoiceInfo): 0 | 1 | 2 {
  const s = `${v.name} ${v.voiceURI ?? ''}`;
  return /premium/i.test(s) ? 2 : /enhanced/i.test(s) ? 1 : 0;
}
/** A novelty or character voice (a joke, a cartoon, a grandparent). */
export const isNovelty = (v: VoiceInfo): boolean => NOVELTY.has(baseName(v.name));
const isBritish = (v: VoiceInfo) => /^en[-_]GB$/i.test(v.lang);
const isEnglish = (v: VoiceInfo) => /^en([-_]|$)/i.test(v.lang);

/** How well a voice suits, higher better; null when it is not a man speaking English. */
export function butlerScore(v: VoiceInfo): number | null {
  const name = baseName(v.name);
  const quality = voiceQuality(v);
  const rank = (list: string[], tier: number) => {
    const at = list.indexOf(name);
    return at < 0 ? null : tier * 100 + quality * 20 + (list.length - at);
  };
  if (isNovelty(v)) return null;
  if (isBritish(v)) return rank(BRITISH_BUTLERS, 3);
  if (isEnglish(v)) return rank(ENGLISH_MEN, 1);
  return null;
}

/** The voice to use when the owner has not picked one, or null for the system's own. */
export function butlerVoice<V extends VoiceInfo>(voices: readonly V[]): V | null {
  let best: V | null = null;
  let bestScore = -1;
  for (const v of voices) {
    const score = butlerScore(v);
    if (score !== null && score > bestScore) { best = v; bestScore = score; }
  }
  return best;
}

/** The butler's delivery: unhurried, at the voice's own pitch. The system's default is 1 and 1. */
export const BUTLER_DELIVERY = { rate: 0.94, pitch: 1 } as const;
/** A voice the owner picked speaks as before. */
export const PICKED_DELIVERY = { rate: 1.05, pitch: 1 } as const;

/** When the British voice in use is a compact one (or there is none), the finer download to
    suggest in Settings → Voice; null when one is already installed. */
export function betterVoiceHint(voices: readonly VoiceInfo[]): string | null {
  const best = butlerVoice(voices);
  if (best && isBritish(best) && voiceQuality(best) > 0) return null;
  return 'Daniel (Enhanced)';
}

/** The line the Preview button speaks. */
export const PREVIEW_LINE = 'Good evening. The canvas is in order, and I am at your service whenever you need me.';
