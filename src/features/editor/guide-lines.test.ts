import { describe, expect, it } from 'vitest';

import { FINE_CELLS, MAX_LINES_PER_AXIS, guideLines } from './guide-lines';

/** The spacing of evenly spaced lines. */
const spacing = (lines: readonly number[]): number =>
  (Math.max(...lines) - Math.min(...lines)) / (lines.length - 1);

describe('guideLines', () => {
  it('splits the crop into thirds', () => {
    expect(guideLines('thirds', 1.5)).toStrictEqual({ xs: [1 / 3, 2 / 3], ys: [1 / 3, 2 / 3] });
  });

  it.each([1.5, 1, 0.8, 1.91])('draws square cells through the centre at %s', (aspect) => {
    const { xs, ys } = guideLines('fine', aspect);
    for (const lines of [xs, ys]) {
      expect(lines).toContainEqual(0.5);
      expect(Math.min(...lines)).toBeGreaterThan(0);
      expect(Math.max(...lines)).toBeLessThan(1);
    }
    // A gap of dx crop widths is dx · aspect crop heights.
    expect(spacing(xs) * aspect).toBeCloseTo(spacing(ys), 9);
    expect(Math.min(xs.length, ys.length)).toBe(FINE_CELLS - 1);
  });
});

describe('fine grid density', () => {
  it('stays bounded for an extreme crop aspect', () => {
    for (const aspect of [800, 1 / 800]) {
      const { xs, ys } = guideLines('fine', aspect);
      expect(xs.length).toBeLessThanOrEqual(MAX_LINES_PER_AXIS);
      expect(ys.length).toBeLessThanOrEqual(MAX_LINES_PER_AXIS);
    }
  });
});
