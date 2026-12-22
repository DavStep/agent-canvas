import { expect, it } from 'vitest';
import { imageBudget, imageSize } from './imageInput.ts';

it('reads dimensions without decoding the raster or trusting an extension', () => {
  const gif = Buffer.from('47494638396120001000', 'hex');
  const jpeg = Buffer.from('ffd8ffe000040000ffc2000b080010002001011100ffd9', 'hex');
  const webp = Buffer.from('524946461600000057454250565038580a000000000000001f00000f0000', 'hex');
  for (const [mime, bytes] of [['gif',gif],['jpeg',jpeg],['webp',webp]] as const) {
    expect(imageSize(bytes, 'image/' + mime)).toEqual({ width: 32, height: 16 });
    expect(() => imageSize(bytes, 'image/png')).toThrow(/mismatched/);
  }
  expect(() => imageSize(jpeg.subarray(0, 12), 'image/jpeg')).toThrow(/Unreadable/);
});

it('rejects extreme aspect ratios, excessive area and combined decoded sizes', () => {
  const gif = Buffer.from('474946383961ffff0100', 'hex');
  expect(() => imageSize(gif, 'image/gif')).toThrow(/16,384/);
  gif.writeUInt16LE(7000, 6);
  gif.writeUInt16LE(7000, 8);
  expect(() => imageSize(gif, 'image/gif')).toThrow(/36 megapixels/);
  expect(() => imageBudget(2000, 60_000_001)).toThrow(/separately/);
});
