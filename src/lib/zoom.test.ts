import { describe, expect, it } from 'vitest';

import { FIT_VIEW, MAX_SCALE, fitScale, panBy, resolve, wheelFactor, zoomAt } from './zoom';
import type { Frame } from './zoom';

const frame: Frame = { viewW: 1000, viewH: 500, imageW: 4000, imageH: 2000 };

describe('fitScale and resolve', () => {
  it('fits the image into the view', () => {
    expect(fitScale(frame)).toBe(0.25);
    expect(resolve(FIT_VIEW, frame)).toStrictEqual({ scale: 0.25, x: 0, y: 0 });
  });

  it('centres an axis the image does not fill', () => {
    const tall: Frame = { viewW: 1000, viewH: 1000, imageW: 4000, imageH: 2000 };
    expect(resolve(FIT_VIEW, tall)).toStrictEqual({ scale: 0.25, x: 0, y: 250 });
  });
});

describe('zoomAt', () => {
  it('zooms around the view centre', () => {
    expect(zoomAt(FIT_VIEW, frame, { factor: 2, x: 500, y: 250 })).toStrictEqual({
      scale: 0.5,
      cx: 0.5,
      cy: 0.5,
    });
  });

  it('keeps the image point under the pointer in place', () => {
    const zoomed = zoomAt(FIT_VIEW, frame, { factor: 2, x: 0, y: 0 });
    const { x, y } = resolve(zoomed, frame);
    expect([x, y]).toStrictEqual([0, 0]);

    const off = zoomAt(FIT_VIEW, frame, { factor: 3, x: 200, y: 100 });
    const placed = resolve(off, frame);
    // The point at 200px of the fitted image (800px of the source) stays under the pointer.
    expect(placed.x + 800 * placed.scale).toBeCloseTo(200);
  });

  it('snaps to fit when zooming out past it', () => {
    const zoomed = zoomAt(FIT_VIEW, frame, { factor: 2, x: 500, y: 250 });
    expect(zoomAt(zoomed, frame, { factor: 0.1, x: 500, y: 250 })).toStrictEqual(FIT_VIEW);
  });

  it('stops at the maximum scale', () => {
    expect(zoomAt(FIT_VIEW, frame, { factor: 1000, x: 500, y: 250 }).scale).toBe(MAX_SCALE);
  });
});

describe('panBy', () => {
  it('moves the image with the pointer', () => {
    const view = { scale: 1, cx: 0.5, cy: 0.5 };
    expect(panBy(view, frame, { dx: 100, dy: 0 }).cx).toBeCloseTo(0.5 - 100 / 4000);
  });

  it('stops at the image edge', () => {
    const view = { scale: 1, cx: 0.5, cy: 0.5 };
    const { x, y } = resolve(panBy(view, frame, { dx: 99_999, dy: -99_999 }), frame);
    expect(x).toBe(0);
    expect(y).toBe(500 - 2000);
  });

  it('starts from the centre this pane shows when the shared one is clamped here', () => {
    const narrow: Frame = { viewW: 600, viewH: 600, imageW: 1000, imageH: 1000 };
    // A wider pane set the shared centre near its left edge; this pane clamps it to 0.3.
    const view = { scale: 1, cx: 0.1, cy: 0.5 };
    expect(panBy(view, narrow, { dx: -50, dy: 0 }).cx).toBeCloseTo(0.35);
  });

  it('leaves a fitted image alone', () => {
    expect(panBy(FIT_VIEW, frame, { dx: 100, dy: 100 })).toBe(FIT_VIEW);
  });
});

describe('wheelFactor', () => {
  it('zooms in on wheel up and out on wheel down', () => {
    expect(wheelFactor(100, false)).toBeLessThan(1);
    expect(wheelFactor(-100, false)).toBeGreaterThan(1);
    expect(wheelFactor(-10, true)).toBeGreaterThan(wheelFactor(-10, false));
  });
});
