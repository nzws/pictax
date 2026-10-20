/**
 * Guides drawn over the crop: rule-of-thirds while the crop moves, a fine grid of square
 * cells while the photo is straightened, so a horizon can be laid along a line.
 */
export type GuideKind = 'thirds' | 'fine';

/** Cells along the crop's shorter side in the fine grid. */
export const FINE_CELLS = 8;

/** Line positions as fractions of the crop's width (`xs`) and height (`ys`). */
export interface GuideLines {
  xs: readonly number[];
  ys: readonly number[];
}

/** Lines `step` apart through the centre, strictly inside 0..1. */
function centred(step: number): number[] {
  const reach = Math.floor(0.5 / step - 1e-9);
  return Array.from({ length: reach * 2 + 1 }, (_, i) => 0.5 + (i - reach) * step);
}

/**
 * The lines of `kind` for a crop whose pixel width / height is `aspect`. Fine cells are square
 * on screen and a line crosses the centre both ways.
 */
export function guideLines(kind: GuideKind, aspect: number): GuideLines {
  if (kind === 'thirds') {
    return { xs: [1 / 3, 2 / 3], ys: [1 / 3, 2 / 3] };
  }
  const cell = 1 / FINE_CELLS;
  return aspect >= 1
    ? { xs: centred(cell / aspect), ys: centred(cell) }
    : { xs: centred(cell), ys: centred(cell * aspect) };
}
