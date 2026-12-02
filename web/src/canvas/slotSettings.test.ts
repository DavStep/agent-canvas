import { describe, expect, it } from 'vitest';
import { DEFAULT_SLOT_SETTINGS, parseSlotSettings } from './slotSettings.ts';

describe('card order settings', () => {
  it('default to no auto-tidy and folding after eight hours; damaged text reads as the default', () => {
    expect(DEFAULT_SLOT_SETTINGS).toEqual({ hideFinishedInfra: true, autoTidy: false, foldAfterHours: 8 });
    expect(parseSlotSettings('{"hideFinishedInfra":false}').hideFinishedInfra).toBe(false);
    expect(parseSlotSettings(null)).toEqual(DEFAULT_SLOT_SETTINGS);
    expect(parseSlotSettings('{nope')).toEqual(DEFAULT_SLOT_SETTINGS);
    expect(parseSlotSettings('{"autoTidy":true,"foldAfterHours":null}')).toEqual({ hideFinishedInfra: true, autoTidy: true, foldAfterHours: null });
    expect(parseSlotSettings('{"autoTidy":"yes","foldAfterHours":-3}')).toEqual(DEFAULT_SLOT_SETTINGS);
  });
});
