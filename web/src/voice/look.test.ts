// The call's look: the pixel globe is the default (also for settings saved before it was), the
// letters stay when picked since; and the disc's three states follow the call's moods.
import { describe, expect, it } from 'vitest';
import { discState } from './camoDisc.ts';
import { DEFAULT_VOICE_SETTINGS, parseVoiceSettings } from './settings.ts';

describe('call look', () => {
  it('defaults to the pixel globe, even over letters saved before 0.2.2', () => {
    expect(DEFAULT_VOICE_SETTINGS.style).toBe('dots');
    expect(parseVoiceSettings(JSON.stringify({ mode: 'speech', style: 'letters' })).style).toBe('dots');
    expect(parseVoiceSettings(JSON.stringify({ style: 'letters', look: 2 })).style).toBe('letters');
    expect(parseVoiceSettings(JSON.stringify({ style: 'dots', look: 2 })).style).toBe('dots');
  });

  it('maps the call’s moods onto voicestage’s idle, speaking and processing', () => {
    expect(discState('listening')).toBe('idle');
    expect(discState('connecting')).toBe('idle');
    expect(discState('muted')).toBe('idle');
    expect(discState('speaking')).toBe('speaking');
    expect(discState('thinking')).toBe('processing');
    expect(discState('acting')).toBe('processing');
  });
});
