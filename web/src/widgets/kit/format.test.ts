import { describe, expect, it } from 'vitest';
import { formatValue } from './format.ts';
import { SERIES, seriesColor, zoneColor } from './colors.ts';

describe('formatValue', () => {
  it.each([
    [1234, undefined, undefined, '1,234'],
    [12.345, 'number', undefined, '12.35'],
    [950, 'compact', undefined, '950'],
    [1200, 'compact', undefined, '1.2K'],
    [3_400_000, 'compact', undefined, '3.4M'],
    [36, 'percent', undefined, '36%'],
    [24.1, 'money', undefined, '$24.10'],
    [1204, 'money', undefined, '$1,204'],
    [0.5, 'money', undefined, '$0.50'],
    [1_200_000, 'tokens', undefined, '1.2M tokens'],
    [45_000, 'duration', undefined, '45s'],
    [252_000, 'duration', undefined, '4m 12s'],
    [3_720_000, 'duration', undefined, '1h 2m'],
    [5, 'number', 's', '5 s'],
    [87, 'number', '%', '87%'],
  ] as const)('%s as %s %s → %s', (n, kind, unit, out) => {
    expect(formatValue(n, kind, unit)).toBe(out);
  });
  it('never prints NaN', () => {
    expect(formatValue(Number.NaN)).toBe('–');
  });
});

describe('colours', () => {
  it('starts generic series at blue and keeps the focus purple last', () => {
    expect(seriesColor(0)).toBe('var(--chart-5)');
    expect(SERIES).toEqual(['--chart-5', '--chart-2', '--chart-3', '--chart-4', '--chart-6', '--chart-1']);
    expect(seriesColor(6)).toBe('var(--chart-5)');
  });
  it('gives a zone its own hue, and the quiet grey for hue 6', () => {
    expect(zoneColor(0)).toBe('var(--chart-1)');
    expect(zoneColor(4)).toBe('var(--chart-5)');
    expect(zoneColor(6)).toBe('var(--chart-quiet)');
  });
});
