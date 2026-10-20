import { describe, expect, it } from 'vitest';

import { ColorLut } from '../../lib/color';
import { DEFAULT_RECIPE } from '../../lib/recipe';
import { paintPreview } from './draw-preview';
import type { PreviewContext } from './draw-preview';

const BLACK = 0;
const WHITE = 255;
const GREY = 128;

function nothing(): void {
  // A transform does not change the blended pixel.
}

/**
 * A one-pixel canvas whose `drawImage` resamples a black and a white source pixel into one
 * mid-grey pixel, the way scaling or rotating blends neighbouring pixels.
 */
function blendingCanvas(): { context: PreviewContext; pixel: () => number[] } {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  let data = new Uint8ClampedArray(4);
  const image = (): ImageData => ({
    data,
    width: 1,
    height: 1,
    colorSpace: 'srgb',
  });
  const context: PreviewContext = {
    canvas,
    imageSmoothingQuality: 'high',
    setTransform: nothing,
    clearRect: () => {
      data = new Uint8ClampedArray(4);
    },
    translate: nothing,
    rotate: nothing,
    scale: nothing,
    drawImage: () => {
      data = new Uint8ClampedArray([GREY, GREY, GREY, 255]);
    },
    getImageData: image,
    putImageData: (next: ImageData) => {
      data = new Uint8ClampedArray(next.data);
    },
  };
  return { context, pixel: () => [...data] };
}

describe('preview painting', () => {
  it('adjusts colour on the resampled pixels, like the export', () => {
    const lut = new ColorLut({ exposure: 1, contrast: 40, saturation: 0, temperature: 0 });
    const source = document.createElement('canvas');
    source.width = 2;
    source.height = 1;
    const { context, pixel } = blendingCanvas();

    paintPreview(context, source, { ...DEFAULT_RECIPE, lut });

    const [red, green, blue] = lut.apply(GREY, GREY, GREY);
    expect(pixel()).toStrictEqual([red, green, blue, 255]);
    // Adjusting before resampling would blend the adjusted black and white instead.
    const [black] = lut.apply(BLACK, BLACK, BLACK);
    const [white] = lut.apply(WHITE, WHITE, WHITE);
    expect(red).not.toBe(Math.round((black + white) / 2));
  });

  it('shows the resampled pixels untouched without adjustments', () => {
    const source = document.createElement('canvas');
    source.width = 2;
    source.height = 1;
    const { context, pixel } = blendingCanvas();

    paintPreview(context, source, { ...DEFAULT_RECIPE, lut: null });

    expect(pixel()).toStrictEqual([GREY, GREY, GREY, 255]);
  });
});
