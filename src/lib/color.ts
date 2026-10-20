import type { Adjustments } from '../bindings/Adjustments';
import { fma } from './fma';

// Port of `src-tauri/src/edit/color.rs`. Both sides are checked against
// `src-tauri/tests/fixtures/color-vectors.json`, so the preview matches the export.
// Rust uses fused `mul_add`; the tables use the exact `fma`, and per pixel the cheap
// unfused result is only recomputed exactly when it lands next to a rounding boundary.

const TEMPERATURE_STRENGTH = 0.2;
const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;
const BOUNDARY_EPSILON = 1e-7;
const NEAR_BOUNDARY = -1;

type Rgb = readonly [number, number, number];

function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value: number): number {
  return value <= 0.0031308 ? value * 12.92 : fma(1.055, value ** (1 / 2.4), -0.055);
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export const NEUTRAL_ADJUSTMENTS: Adjustments = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
};

export function isNeutral(adjustments: Adjustments): boolean {
  return (
    adjustments.exposure === 0 &&
    adjustments.contrast === 0 &&
    adjustments.saturation === 0 &&
    adjustments.temperature === 0
  );
}

function exactChannel(rgb: Rgb, channel: number, saturation: number): number {
  const [red, green, blue] = rgb;
  const luma = fma(LUMA_B, blue, fma(LUMA_R, red, LUMA_G * green));
  const value = rgb[channel] ?? 0;
  return Math.round(clamp01(fma(value - luma, saturation, luma)) * 255);
}

function fastChannel(value: number, luma: number, saturation: number): number {
  const mixed = (value - luma) * saturation + luma;
  const scaled = (mixed < 0 ? 0 : Math.min(mixed, 1)) * 255;
  const rounded = Math.floor(scaled + 0.5);
  return Math.abs(scaled + 0.5 - rounded) < BOUNDARY_EPSILON ? NEAR_BOUNDARY : rounded;
}

function channelTable(channelGain: number, contrast: number): Float64Array {
  const out = new Float64Array(256);
  for (let i = 0; i < 256; i += 1) {
    const linear = srgbToLinear(i / 255) * channelGain;
    out[i] = fma(linearToSrgb(clamp01(linear)) - 0.5, contrast, 0.5);
  }
  return out;
}

/** Steps 1-5 of the pipeline depend only on the channel value, so they are tabulated. */
export class ColorLut {
  readonly #red: Float64Array;
  readonly #green: Float64Array;
  readonly #blue: Float64Array;
  readonly #saturation: number;
  readonly identity: boolean;

  constructor(adjustments: Adjustments) {
    const gain = 2 ** adjustments.exposure;
    const warmth = adjustments.temperature / 100;
    const contrast = 1 + adjustments.contrast / 100;
    this.#red = channelTable(gain * fma(TEMPERATURE_STRENGTH, warmth, 1), contrast);
    this.#green = channelTable(gain, contrast);
    this.#blue = channelTable(gain * fma(-TEMPERATURE_STRENGTH, warmth, 1), contrast);
    this.#saturation = 1 + adjustments.saturation / 100;
    this.identity = isNeutral(adjustments);
  }

  apply(red: number, green: number, blue: number): [number, number, number] {
    const rgb: Rgb = [this.#red[red] ?? 0, this.#green[green] ?? 0, this.#blue[blue] ?? 0];
    return [
      exactChannel(rgb, 0, this.#saturation),
      exactChannel(rgb, 1, this.#saturation),
      exactChannel(rgb, 2, this.#saturation),
    ];
  }

  /** Writes the adjusted RGBA pixels of `source` into `target`, copying alpha. */
  applyPixels(source: Uint8ClampedArray, target: Uint8ClampedArray): void {
    if (this.identity) {
      target.set(source);
      return;
    }
    // Hot loop for live slider drags: locals instead of fields, no per-pixel allocation; the
    // exact path (and its tuple) only runs for values that land on a rounding boundary.
    const saturation = this.#saturation;
    const red = this.#red;
    const green = this.#green;
    const blue = this.#blue;
    for (let i = 0; i < source.length; i += 4) {
      const rv = red[source[i] ?? 0] ?? 0;
      const gv = green[source[i + 1] ?? 0] ?? 0;
      const bv = blue[source[i + 2] ?? 0] ?? 0;
      const luma = LUMA_B * bv + (LUMA_R * rv + LUMA_G * gv);
      const ro = fastChannel(rv, luma, saturation);
      const go = fastChannel(gv, luma, saturation);
      const bo = fastChannel(bv, luma, saturation);
      target[i] = ro === NEAR_BOUNDARY ? exactChannel([rv, gv, bv], 0, saturation) : ro;
      target[i + 1] = go === NEAR_BOUNDARY ? exactChannel([rv, gv, bv], 1, saturation) : go;
      target[i + 2] = bo === NEAR_BOUNDARY ? exactChannel([rv, gv, bv], 2, saturation) : bo;
      target[i + 3] = source[i + 3] ?? 255;
    }
  }
}
