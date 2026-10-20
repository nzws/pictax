import { describe, expect, it } from 'vitest';

import vectors from '../../src-tauri/tests/fixtures/color-vectors.json';
import { ColorLut, NEUTRAL_ADJUSTMENTS } from './color';

/** Pixels whose channels walk through every byte value at different strides. */
function samplePixels(count: number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i += 1) {
    pixels.set([i % 256, (i * 7) % 256, (i * 13) % 256, 255], i * 4);
  }
  return pixels;
}

function applyEach(lut: ColorLut, source: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(source.length);
  for (let i = 0; i < source.length; i += 4) {
    const [red = 0, green = 0, blue = 0] = source.subarray(i, i + 3);
    out.set([...lut.apply(red, green, blue), source[i + 3] ?? 0], i);
  }
  return out;
}

describe('colour lookup table', () => {
  it('reproduces every shared Rust vector exactly', () => {
    expect(vectors).toHaveLength(60);
    const actual = vectors.map((vector) => {
      const [red = 0, green = 0, blue = 0] = vector.input;
      return { ...vector, output: new ColorLut(vector.adjustments).apply(red, green, blue) };
    });
    expect(actual).toStrictEqual(vectors);
  });

  it('applies the same math to RGBA buffers and keeps alpha', () => {
    const adjustments = { exposure: 0.4, contrast: 20, saturation: 15, temperature: 10 };
    const lut = new ColorLut(adjustments);
    const source = new Uint8ClampedArray([200, 120, 40, 77, 12, 90, 230, 255]);
    const target = new Uint8ClampedArray(source.length);
    lut.applyPixels(source, target);
    expect([...target]).toStrictEqual([
      ...lut.apply(200, 120, 40),
      77,
      ...lut.apply(12, 90, 230),
      255,
    ]);
  });

  it.each([
    { exposure: 0, contrast: -60, saturation: 0, temperature: 0 },
    { exposure: 1.35, contrast: 35, saturation: -40, temperature: 25 },
    { exposure: -0.8, contrast: -10, saturation: 80, temperature: -70 },
  ])('gives the per-pixel fast path the exact answer for %o', (adjustments) => {
    const lut = new ColorLut(adjustments);
    const source = samplePixels(256 * 3);
    const target = new Uint8ClampedArray(source.length);
    lut.applyPixels(source, target);
    expect(target).toStrictEqual(applyEach(lut, source));
  });

  it('is the identity for neutral adjustments on every value', () => {
    const lut = new ColorLut(NEUTRAL_ADJUSTMENTS);
    const greys = Array.from({ length: 256 }, (_, i) => i);
    expect(greys.map((i) => lut.apply(i, i, i))).toStrictEqual(greys.map((i) => [i, i, i]));
  });
});
