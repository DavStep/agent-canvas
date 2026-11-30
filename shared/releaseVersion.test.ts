import { describe, expect, it } from 'vitest';
import { newerRelease } from './releaseVersion.ts';

describe('release order', () => {
  const legacy = { version: '0.2.43' };
  const first = { version: '0.0.1', releaseBuild: 1 };
  it('crosses the baseline once, even when display versions overlap', () => {
    expect(newerRelease(first, legacy)).toBe(true);
    expect(newerRelease(legacy, first)).toBe(false);
    expect(newerRelease({ ...legacy, releaseBuild: 50 }, legacy)).toBe(true);
  });
  it('requires both numbers to advance in the new series', () => {
    expect(newerRelease({ version: '0.1.0', releaseBuild: 2 }, first)).toBe(true);
    expect(newerRelease({ ...first, releaseBuild: 2 }, first)).toBe(false);
    expect(newerRelease({ ...first, version: '0.0.2' }, first)).toBe(false);
    expect(newerRelease({ ...first, releaseBuild: -1 }, legacy)).toBe(false);
  });
});
