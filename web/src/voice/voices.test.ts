import { describe, expect, it } from 'vitest';
import { betterVoiceHint, butlerScore, butlerVoice, BUTLER_DELIVERY, PICKED_DELIVERY, voiceQuality, type VoiceInfo } from './voices.ts';

const v = (name: string, lang: string, voiceURI?: string): VoiceInfo => ({ name, lang, voiceURI, localService: true });
// What `say -v '?'` lists on this Mac, as Web Speech names them.
const THIS_MAC = [
  v('Samantha', 'en-US'), v('Albert', 'en-US'), v('Bad News', 'en-US'), v('Daniel', 'en-GB'), v('Eddy (English (UK))', 'en-GB'),
  v('Grandpa (English (UK))', 'en-GB'), v('Karen', 'en-AU'), v('Moira', 'en-IE'), v('Reed (English (UK))', 'en-GB'), v('Reed (English (US))', 'en-US'),
  v('Rocko (English (UK))', 'en-GB'), v('Fred', 'en-US'), v('Zarvox', 'en-US'), v('Thomas', 'fr-FR'), v('Anna', 'de-DE'),
];

describe('the butler voice (speech mode, nothing picked)', () => {
  it('takes the best British man installed: Daniel on a Mac without downloads', () => {
    expect(butlerVoice(THIS_MAC)?.name).toBe('Daniel');
  });

  it('prefers a Premium or Enhanced download of a British butler voice to the built-in one', () => {
    expect(butlerVoice([...THIS_MAC, v('Daniel (Enhanced)', 'en-GB')])?.name).toBe('Daniel (Enhanced)');
    expect(butlerVoice([...THIS_MAC, v('Daniel (Enhanced)', 'en-GB'), v('Arthur (Premium)', 'en-GB')])?.name).toBe('Arthur (Premium)');
    // Chromium may name a download plainly and say its quality only in the URI.
    expect(voiceQuality(v('Oliver', 'en-GB', 'com.apple.voice.enhanced.en-GB.Oliver'))).toBe(1);
    expect(butlerVoice([...THIS_MAC, v('Oliver', 'en-GB', 'com.apple.voice.enhanced.en-GB.Oliver')])?.name).toBe('Oliver');
  });

  it('falls back to another British man, then any Englishman, never a woman or a novelty voice', () => {
    const noDaniel = THIS_MAC.filter((x) => x.name !== 'Daniel');
    expect(butlerVoice(noDaniel)?.name).toBe('Reed (English (UK))');
    const american = [v('Samantha', 'en-US'), v('Alex', 'en-US'), v('Zarvox', 'en-US'), v('Bad News', 'en-US'), v('Albert', 'en-US')];
    expect(butlerVoice(american)?.name).toBe('Alex');
    expect(butlerVoice([v('Samantha', 'en-US'), v('Karen', 'en-AU'), v('Zarvox', 'en-US')])).toBeNull();
    expect(butlerScore(v('Thomas', 'fr-FR'))).toBeNull();
  });

  it('speaks a touch slower and lower than a voice the owner picked', () => {
    expect(BUTLER_DELIVERY.rate).toBeLessThan(1);
    expect(BUTLER_DELIVERY.rate).toBeGreaterThan(0.85);
    expect(BUTLER_DELIVERY.pitch).toBeLessThan(1);
    expect(BUTLER_DELIVERY.pitch).toBeGreaterThan(0.8);
    expect(BUTLER_DELIVERY.rate).toBeLessThan(PICKED_DELIVERY.rate);
  });

  it('suggests a finer download until one is installed', () => {
    expect(betterVoiceHint(THIS_MAC)).toBe('Daniel (Enhanced)');
    expect(betterVoiceHint([])).toBe('Daniel (Enhanced)');
    expect(betterVoiceHint([...THIS_MAC, v('Daniel (Enhanced)', 'en-GB')])).toBeNull();
  });
});
