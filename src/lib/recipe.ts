import type { EditRecipe } from '../bindings/EditRecipe';
import { NEUTRAL_ADJUSTMENTS } from './color';
import { FULL_CROP, sameAspect } from './geometry';

/** `EditRecipe::default()` in Rust. */
export const DEFAULT_RECIPE: EditRecipe = {
  quarterTurns: 0,
  straightenDeg: 0,
  aspect: { kind: 'original' },
  crop: FULL_CROP,
  adjustments: NEUTRAL_ADJUSTMENTS,
};

function inRange(value: number, lo: number, hi: number): boolean {
  return Number.isFinite(value) && value >= lo && value <= hi;
}

/** Mirrors `EditRecipe::validate`, the check the backend applies on `save_recipe`. */
export function isValidRecipe(recipe: EditRecipe): boolean {
  const { adjustments: adj, crop } = recipe;
  return (
    Number.isInteger(recipe.quarterTurns) &&
    inRange(recipe.quarterTurns, 0, 3) &&
    inRange(recipe.straightenDeg, -45, 45) &&
    inRange(adj.exposure, -3, 3) &&
    inRange(adj.contrast, -100, 100) &&
    inRange(adj.saturation, -100, 100) &&
    inRange(adj.temperature, -100, 100) &&
    inRange(crop.x, 0, 1) &&
    inRange(crop.y, 0, 1) &&
    crop.width > 0 &&
    crop.height > 0 &&
    crop.x + crop.width <= 1 + 1e-9 &&
    crop.y + crop.height <= 1 + 1e-9
  );
}

export function sameRecipe(left: EditRecipe, right: EditRecipe): boolean {
  const la = left.adjustments;
  const ra = right.adjustments;
  return (
    left.quarterTurns === right.quarterTurns &&
    left.straightenDeg === right.straightenDeg &&
    sameAspect(left.aspect, right.aspect) &&
    left.crop.x === right.crop.x &&
    left.crop.y === right.crop.y &&
    left.crop.width === right.crop.width &&
    left.crop.height === right.crop.height &&
    la.exposure === ra.exposure &&
    la.contrast === ra.contrast &&
    la.saturation === ra.saturation &&
    la.temperature === ra.temperature
  );
}
