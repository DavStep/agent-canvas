import { describe, expect, it } from 'vitest';
import { lowPowerIn } from './dockAnimator.ts';
import { iconPitch, oklch, planetBox, planetIcon, PlanetLoop, png, roundedSquare, TONE } from './planetIcon.ts';

const at = (rgba: Uint8Array, size: number, x: number, y: number) => [...rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];

describe('planetIcon', () => {
  it('keeps Apple’s grid: clear margin, an opaque rounded tile, a soft shadow below', () => {
    const size = 256;
    const img = planetIcon(size);
    expect(at(img, size, 2, 2)[3]).toBe(0); // the corner of the canvas
    expect(at(img, size, 128, 40)[3]).toBe(255); // inside the tile
    expect(at(img, size, 30, 30)[3]).toBeLessThan(40); // outside the tile's rounded corner
    expect(at(img, size, 128, 236)[3]).toBeGreaterThan(at(img, size, 128, 20)[3]!); // shadow falls below, not above
    expect(roundedSquare(0, 0)).toBeLessThan(0);
    expect(roundedSquare(412, 0)).toBeCloseTo(0);
  });

  it('draws the planet in crisp dots where they fit, and smooth where they would not', () => {
    expect(iconPitch(planetBox(1024))).toMatchObject({ smooth: false });
    expect(iconPitch(planetBox(1024)).pitch).toBeGreaterThan(iconPitch(planetBox(1024)).dot);
    expect(iconPitch(planetBox(128))).toEqual({ pitch: 3, dot: 2, smooth: false });
    expect(iconPitch(planetBox(64)).smooth).toBe(true);
    expect(iconPitch(planetBox(16)).smooth).toBe(true);
    // The ball's lit middle is bright at every size.
    for (const size of [16, 64, 156, 512]) {
      const img = planetIcon(size);
      let brightest = 0;
      for (let y = Math.floor(size * 0.35); y < size * 0.65; y++) for (let x = Math.floor(size * 0.35); x < size * 0.65; x++) brightest = Math.max(brightest, at(img, size, x, y)[0]!);
      expect(brightest).toBeGreaterThan(150);
    }
  });

  it('is white on charcoal at rest and at work: no hue in the tile, the glow, the ball or the rings', () => {
    const chroma = (img: Uint8Array) => { let most = 0; for (let i = 0; i < img.length; i += 4) most = Math.max(most, Math.max(img[i]!, img[i + 1]!, img[i + 2]!) - Math.min(img[i]!, img[i + 1]!, img[i + 2]!)); return most; };
    expect(chroma(planetIcon(1024))).toBe(0);
    expect(chroma(planetIcon(32))).toBe(0);
    expect(chroma(new PlanetLoop(156, 30).frame(7, 'idle'))).toBe(0);
    // Any other state glows in its colour on the tile.
    for (const tone of ['working', 'needs', 'look', 'done', 'interrupted'] as const) expect(chroma(planetIcon(156, { tone }))).toBeGreaterThan(20);
  });

  it('keeps the planet white in every state: the state is only the glow behind it, brightest at the middle', () => {
    const size = 156;
    const loop = new PlanetLoop(size, 30);
    const rest = loop.frame(7, 'idle');
    for (const tone of ['working', 'needs', 'look', 'done', 'interrupted'] as const) {
      const img = loop.frame(7, tone);
      // Where a dot is drawn fully (the same pixel bright white at rest), it is white in this state too.
      let checked = 0;
      for (let i = 0; i < img.length; i += 4) {
        if (rest[i]! < 236) continue;
        checked++;
        expect(Math.max(img[i]!, img[i + 1]!, img[i + 2]!) - Math.min(img[i]!, img[i + 1]!, img[i + 2]!)).toBeLessThan(12);
      }
      expect(checked).toBeGreaterThan(10);
      // The glow: a bare tile pixel near the middle is coloured more than one near the tile's edge.
      const hue = (x: number, y: number) => { const p = at(img, size, x, y); return Math.max(p[0]!, p[1]!, p[2]!) - Math.min(p[0]!, p[1]!, p[2]!); };
      expect(hue(Math.round(size * 0.5), Math.round(size * 0.2))).toBeGreaterThan(hue(Math.round(size * 0.2), Math.round(size * 0.2)));
    }
    expect(TONE.needs.color).toEqual(oklch(0.8, 0.16, 75));
  });

  it('crossfades a state by mixing the two glows under the same planet', () => {
    const loop = new PlanetLoop(128, 30);
    const a = loop.frame(3, 'idle'), b = loop.frame(3, 'needs'), mid = loop.frame(3, 'needs', { from: 'idle', t: 0.5 });
    let between = 0;
    for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] && mid[i]! > Math.min(a[i]!, b[i]!) && mid[i]! < Math.max(a[i]!, b[i]!)) between++;
    expect(between).toBeGreaterThan(100);
    expect([...loop.frame(3, 'needs', { from: 'idle', t: 1 })]).toEqual([...b]);
  });

  it('loops one whole turn without a jump: the frame after the last is the first', () => {
    const loop = new PlanetLoop(128, 60);
    expect(loop.turnAt(60)).toBe(loop.turnAt(0));
    expect([...loop.frame(60, 'idle')]).toEqual([...loop.frame(0, 'idle')]);
    // Frames next to each other differ (it moves), a little.
    const a = loop.frame(0, 'idle'), b = loop.frame(1, 'idle');
    let changed = 0;
    for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i]) changed++;
    expect(changed).toBeGreaterThan(0);
    expect(changed).toBeLessThan(128 * 128 * 0.2);
    // The last frame leads into the first as closely as any two neighbours do.
    const last = loop.frame(59, 'idle');
    let seam = 0;
    for (let i = 0; i < a.length; i += 4) if (a[i] !== last[i]) seam++;
    expect(seam).toBeLessThan(changed * 3);
  });

  it('writes a PNG', () => {
    const file = png(16, planetIcon(16));
    expect([...file.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  });

  it('reads Low Power Mode from pmset', () => {
    expect(lowPowerIn(' powermode            1\n')).toBe(true);
    expect(lowPowerIn(' lowpowermode         1\n')).toBe(true);
    expect(lowPowerIn(' powermode            2\n')).toBe(false);
    expect(lowPowerIn(' lowpowermode         0\n')).toBe(false);
  });
});
