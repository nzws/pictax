import { describe, expect, it } from 'vitest';

import type { EditRecipe } from '../bindings/EditRecipe';
import type { CropHandle, Size } from './geometry';
import {
  cropPixelRatio,
  defaultCrop,
  lockedRatio,
  moveCrop,
  orientedSize,
  resizeCrop,
  straightenScale,
  turnRecipe,
  withAspect,
} from './geometry';

const LANDSCAPE: Size = { width: 6000, height: 4000 };

interface Placement {
  frame: Size;
  deg: number;
  scale: number;
}

/** Is the frame corner inside the image rotated by `deg` and scaled by `scale`? */
function coveredBy({ frame, deg, scale }: Placement, [px, py]: readonly [number, number]): boolean {
  const rad = (-deg * Math.PI) / 180;
  const x = px - frame.width / 2;
  const y = py - frame.height / 2;
  const ix = (x * Math.cos(rad) - y * Math.sin(rad)) / scale;
  const iy = (x * Math.sin(rad) + y * Math.cos(rad)) / scale;
  const eps = 1e-6;
  return Math.abs(ix) <= frame.width / 2 + eps && Math.abs(iy) <= frame.height / 2 + eps;
}

const RECIPE: EditRecipe = {
  quarterTurns: 0,
  straightenDeg: 0,
  aspect: { kind: 'original' },
  crop: { x: 0, y: 0, width: 1, height: 1 },
  adjustments: { exposure: 0, contrast: 0, saturation: 0, temperature: 0 },
};

describe('orientedSize', () => {
  it('swaps the edges on odd quarter turns only', () => {
    expect(orientedSize(LANDSCAPE, 0)).toStrictEqual(LANDSCAPE);
    expect(orientedSize(LANDSCAPE, 1)).toStrictEqual({ width: 4000, height: 6000 });
    expect(orientedSize(LANDSCAPE, 2)).toStrictEqual(LANDSCAPE);
    expect(orientedSize(LANDSCAPE, 3)).toStrictEqual({ width: 4000, height: 6000 });
  });
});

describe('straightenScale', () => {
  it('is 1 without straightening', () => {
    expect(straightenScale(LANDSCAPE, 0)).toBe(1);
  });

  it('scales a square by sqrt(2) at 45 degrees', () => {
    expect(straightenScale({ width: 100, height: 100 }, 45)).toBeCloseTo(Math.SQRT2, 12);
  });

  it.each([-45, -12.5, -3, 1, 7.25, 30, 45])(
    'leaves no empty corners and is minimal at %f degrees',
    (deg) => {
      const frame = { width: 6000, height: 4000 };
      const scale = straightenScale(frame, deg);
      const corners: [number, number][] = [
        [0, 0],
        [frame.width, 0],
        [0, frame.height],
        [frame.width, frame.height],
      ];
      expect(corners.every((corner) => coveredBy({ frame, deg, scale }, corner))).toBe(true);
      expect(
        corners.every((corner) => coveredBy({ frame, deg, scale: scale * 0.999 }, corner)),
      ).toBe(false);
    },
  );
});

describe('defaultCrop', () => {
  it('is the full frame for free and original aspects', () => {
    expect(defaultCrop(LANDSCAPE, null)).toStrictEqual({ x: 0, y: 0, width: 1, height: 1 });
    const original = defaultCrop(LANDSCAPE, lockedRatio({ kind: 'original' }, LANDSCAPE));
    expect(original.width).toBeCloseTo(1, 12);
    expect(original.height).toBeCloseTo(1, 12);
  });

  it('centres the largest 4:5 rect in a landscape frame', () => {
    const crop = defaultCrop(LANDSCAPE, 4 / 5);
    expect(crop.height).toBe(1);
    expect(crop.width * 6000).toBeCloseTo(3200, 9);
    expect(crop.x).toBeCloseTo((1 - crop.width) / 2, 12);
    expect(cropPixelRatio(crop, LANDSCAPE)).toBeCloseTo(0.8, 12);
  });

  it('centres a 1.91:1 rect in a portrait frame', () => {
    const portrait = { width: 4000, height: 6000 };
    const crop = defaultCrop(portrait, 1.91);
    expect(crop.width).toBe(1);
    expect(crop.y).toBeCloseTo((1 - crop.height) / 2, 12);
    expect(cropPixelRatio(crop, portrait)).toBeCloseTo(1.91, 12);
  });
});

describe('moveCrop', () => {
  it('keeps the rect inside the frame', () => {
    const crop = { x: 0.2, y: 0.2, width: 0.5, height: 0.5 };
    expect(moveCrop(crop, 0.9, -0.9)).toStrictEqual({ x: 0.5, y: 0, width: 0.5, height: 0.5 });
  });
});

describe('resizeCrop', () => {
  const start = defaultCrop(LANDSCAPE, 1);
  const handles: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

  it.each(handles)('keeps a locked ratio inside the frame when dragging %s', (handle) => {
    for (const [dx, dy] of [
      [-0.2, -0.3],
      [0.4, 0.4],
      [-2, 2],
      [0.05, -0.01],
    ] as const) {
      const crop = resizeCrop(start, { handle, dx, dy, frame: LANDSCAPE, ratio: 1 });
      expect(cropPixelRatio(crop, LANDSCAPE)).toBeCloseTo(1, 9);
      expect(crop.x).toBeGreaterThanOrEqual(0);
      expect(crop.y).toBeGreaterThanOrEqual(0);
      expect(crop.x + crop.width).toBeLessThanOrEqual(1 + 1e-9);
      expect(crop.y + crop.height).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('pins the opposite corner when dragging a corner', () => {
    const crop = resizeCrop(start, {
      handle: 'se',
      dx: -0.1,
      dy: -0.1,
      frame: LANDSCAPE,
      ratio: 1,
    });
    expect(crop.x).toBeCloseTo(start.x, 12);
    expect(crop.y).toBeCloseTo(start.y, 12);
    expect(crop.width).toBeLessThan(start.width);
  });

  it('moves only the dragged edge without a ratio', () => {
    const crop = resizeCrop(
      { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
      { handle: 'e', dx: 0.2, dy: 0.3, frame: LANDSCAPE, ratio: null },
    );
    expect(crop).toStrictEqual({ x: 0.1, y: 0.1, width: 0.7, height: 0.5 });
  });
});

describe('turnRecipe', () => {
  it('cycles through four turns and refits a fixed crop', () => {
    const square = withAspect(RECIPE, { kind: 'fixed', aspect: 'portrait' }, LANDSCAPE);
    const turned = turnRecipe(square, LANDSCAPE, 1);
    expect(turned.quarterTurns).toBe(1);
    expect(cropPixelRatio(turned.crop, orientedSize(LANDSCAPE, 1))).toBeCloseTo(0.8, 12);
    expect(turnRecipe(RECIPE, LANDSCAPE, -1).quarterTurns).toBe(3);
  });
});
