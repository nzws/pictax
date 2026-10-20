import type { EditRecipe } from '../../bindings/EditRecipe';
import type { ColorLut } from '../../lib/color';
import { orientedSize, straightenScale } from '../../lib/geometry';

/** The parts of a 2D canvas context the preview paints with. */
export type PreviewContext = Pick<
  CanvasRenderingContext2D,
  | 'canvas'
  | 'imageSmoothingQuality'
  | 'setTransform'
  | 'clearRect'
  | 'translate'
  | 'rotate'
  | 'scale'
  | 'drawImage'
  | 'getImageData'
  | 'putImageData'
>;

/**
 * Paints the proxy into the context's canvas (already sized to the turned frame) in the
 * export's order: geometry first (quarter turns, then straightening about the centre with the
 * cover scale), then the colour LUT over the resampled pixels. A null `lut` leaves them unadjusted.
 */
export function paintPreview(
  context: PreviewContext,
  source: HTMLCanvasElement,
  look: Pick<EditRecipe, 'quarterTurns' | 'straightenDeg'> & { lut: ColorLut | null },
): void {
  const { lut, ...recipe } = look;
  const { width, height } = context.canvas;
  const turned = orientedSize(source, recipe.quarterTurns);
  const scale = (width / turned.width) * straightenScale(turned, recipe.straightenDeg);
  context.imageSmoothingQuality = 'high';
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  context.translate(width / 2, height / 2);
  context.rotate((recipe.quarterTurns * Math.PI) / 2 + (recipe.straightenDeg * Math.PI) / 180);
  context.scale(scale, scale);
  context.drawImage(source, -source.width / 2, -source.height / 2);
  context.setTransform(1, 0, 0, 1, 0, 0);
  if (lut === null || lut.identity) {
    return;
  }
  const pixels = context.getImageData(0, 0, width, height);
  lut.applyPixels(pixels.data, pixels.data);
  context.putImageData(pixels, 0, 0);
}
