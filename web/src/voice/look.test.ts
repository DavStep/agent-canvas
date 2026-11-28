// The call's look: the pixel globe is the default (also for settings saved before it was), the
// letters stay when picked since; and the globe follows the call's moods.
import { describe, expect, it } from 'vitest';
import { globeKindOf } from './LetterGlobe.tsx';
import { DEFAULT_VOICE_SETTINGS, parseVoiceSettings } from './settings.ts';

describe('call look', () => {
  it('defaults to the pixel globe, even over letters saved before 0.2.2', () => {
    expect(DEFAULT_VOICE_SETTINGS.style).toBe('dots');
    expect(parseVoiceSettings(JSON.stringify({ mode: 'speech', style: 'letters' })).style).toBe('dots');
    expect(parseVoiceSettings(JSON.stringify({ style: 'letters', look: 2 })).style).toBe('letters');
    expect(parseVoiceSettings(JSON.stringify({ style: 'dots', look: 2 })).style).toBe('dots');
  });

  it('turns the globe calmly while the call listens, and at work while the agent thinks, acts or speaks', () => {
    expect(globeKindOf('listening')).toBe('idle');
    expect(globeKindOf('connecting')).toBe('idle');
    expect(globeKindOf('muted')).toBe('idle');
    expect(globeKindOf('speaking')).toBe('working');
    expect(globeKindOf('thinking')).toBe('working');
    expect(globeKindOf('acting')).toBe('working');
  });
});
