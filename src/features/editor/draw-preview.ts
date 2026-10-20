import type { EditRecipe } from '../../bindings/EditRecipe';
import { orientedSize, straightenScale } from '../../lib/geometry';

/**
 * Draws the proxy into `canvas` (already sized to the turned frame) with the recipe's
 * geometry: quarter turns, then straightening about the centre with the cover scale.
 */
export function drawPreview(
  canvas: HTMLCanvasElement,
  source: HTMLCanvasElement,
  recipe: Pick<EditRecipe, 'quarterTurns' | 'straightenDeg'>,
): void {
  const context = canvas.getContext('2d');
  if (context === null) {
    return;
  }
  const turned = orientedSize(source, recipe.quarterTurns);
  const scale = (canvas.width / turned.width) * straightenScale(turned, recipe.straightenDeg);
  context.imageSmoothingQuality = 'high';
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((recipe.quarterTurns * Math.PI) / 2 + (recipe.straightenDeg * Math.PI) / 180);
  context.scale(scale, scale);
  context.drawImage(source, -source.width / 2, -source.height / 2);
}
