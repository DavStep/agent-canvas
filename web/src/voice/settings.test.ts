import { describe, expect, it } from 'vitest';
import { DEFAULT_REALTIME_VOICE } from '../../../shared/voice.ts';
import { DEFAULT_VOICE_SETTINGS, parseVoiceSettings, realtimeVoiceOf } from './settings.ts';

describe('voice settings: the default voices (0.2.8)', () => {
  it('defaults to the butler: the automatic speech voice and cedar for realtime', () => {
    expect(DEFAULT_VOICE_SETTINGS.speechVoice).toBe('');
    expect(DEFAULT_REALTIME_VOICE).toBe('cedar');
    expect(realtimeVoiceOf(DEFAULT_VOICE_SETTINGS)).toBe('cedar');
    expect(realtimeVoiceOf(parseVoiceSettings(null))).toBe('cedar');
  });

  it('moves only the old default to the new one; a voice the owner picked keeps', () => {
    // Before 0.2.8 every save stored the then default, marin, as though picked.
    expect(realtimeVoiceOf(parseVoiceSettings(JSON.stringify({ mode: 'realtime', realtimeVoice: 'marin', look: 2 })))).toBe('cedar');
    // Picked since (saves carry the mark): kept, marin included.
    expect(realtimeVoiceOf(parseVoiceSettings(JSON.stringify({ realtimeVoice: 'marin', voices: 3 })))).toBe('marin');
    // Any other voice could only have been picked.
    expect(realtimeVoiceOf(parseVoiceSettings(JSON.stringify({ realtimeVoice: 'ash', look: 2 })))).toBe('ash');
    // An unknown voice falls back to the default.
    expect(realtimeVoiceOf(parseVoiceSettings(JSON.stringify({ realtimeVoice: 'nobody', voices: 3 })))).toBe('cedar');
    // Speech: the system pick ('') becomes the butler; a named voice stays.
    expect(parseVoiceSettings(JSON.stringify({ speechVoice: '' })).speechVoice).toBe('');
    expect(parseVoiceSettings(JSON.stringify({ speechVoice: 'Samantha' })).speechVoice).toBe('Samantha');
  });
});

describe('voice settings: the local voices (0.2.15)', () => {
  it('speak with the local Butler by default, at its own pace and full volume', () => {
    expect(DEFAULT_VOICE_SETTINGS.speechEngine).toBe('neural');
    expect(DEFAULT_VOICE_SETTINGS.neuralVoice).toBe('butler');
    expect(parseVoiceSettings(JSON.stringify({ speechVoice: 'Daniel', voices: 3 }))).toMatchObject({ speechEngine: 'neural', neuralVoice: 'butler', speed: 1, volume: 1, speechVoice: 'Daniel' });
  });

  it('keep a choice of engine, voice, speed and volume, and clamp what is out of range', () => {
    expect(parseVoiceSettings(JSON.stringify({ speechEngine: 'system', neuralVoice: 'clear', speed: 1.2, volume: 0.4 }))).toMatchObject({ speechEngine: 'system', neuralVoice: 'clear', speed: 1.2, volume: 0.4 });
    expect(parseVoiceSettings(JSON.stringify({ neuralVoice: 'nobody', speed: 9, volume: -1 }))).toMatchObject({ neuralVoice: 'butler', speed: 1.3, volume: 0 });
  });
});
