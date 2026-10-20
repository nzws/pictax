import { useEffect, useMemo, useRef } from 'react';

import { useElementSize } from '../../app/use-element-size';
import type { CropRect } from '../../bindings/CropRect';
import type { EditRecipe } from '../../bindings/EditRecipe';
import { ColorLut } from '../../lib/color';
import { lockedRatio, orientedSize } from '../../lib/geometry';
import type { Size } from '../../lib/geometry';
import { CropOverlay } from './crop-overlay';
import { paintPreview } from './draw-preview';
import type { GuideKind } from './guide-lines';
import { useProxyImage } from './use-proxy-image';
import type { ProxyImage } from './use-proxy-image';

const STAGE_PADDING = 40;

interface PreviewStageProps {
  url: string | null;
  recipe: EditRecipe;
  /** Before/After: show the photo without colour adjustments. */
  showOriginal: boolean;
  /** Guide lines over the crop, or none. */
  guide: GuideKind | null;
  onCropPreview: (crop: CropRect) => void;
  onCropCommit: () => void;
}

/** The decoded proxy as a canvas, the source every frame is drawn from. */
function useProxyCanvas(proxy: ProxyImage | null): HTMLCanvasElement | null {
  return useMemo(() => {
    if (proxy === null) {
      return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width = proxy.width;
    canvas.height = proxy.height;
    canvas.getContext('2d')?.putImageData(proxy.pixels, 0, 0);
    return canvas;
  }, [proxy]);
}

function fitFrame(frame: Size | null, stage: Size): Size | null {
  if (frame === null) {
    return null;
  }
  const fit = Math.min(
    (stage.width - STAGE_PADDING * 2) / frame.width,
    (stage.height - STAGE_PADDING * 2) / frame.height,
  );
  return fit > 0
    ? { width: Math.round(frame.width * fit), height: Math.round(frame.height * fit) }
    : null;
}

/**
 * The photo with the recipe applied, drawn to a canvas from a downscaled proxy. Each frame is
 * painted in the export's order: the geometry as a canvas transform, then the shared colour LUT
 * over the resampled pixels. The canvas never holds more pixels than the proxy has.
 */
export function PreviewStage({
  url,
  recipe,
  showOriginal,
  guide,
  onCropPreview,
  onCropCommit,
}: PreviewStageProps): React.JSX.Element {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stage = useElementSize(stageRef);
  const proxy = useProxyImage(url);
  const source = useProxyCanvas(proxy);
  const frame = proxy === null ? null : orientedSize(proxy, recipe.quarterTurns);
  const display = fitFrame(frame, stage);
  const displayWidth = display?.width ?? 0;
  const displayHeight = display?.height ?? 0;
  const { adjustments, quarterTurns, straightenDeg } = recipe;
  const lut = useMemo(() => new ColorLut(adjustments), [adjustments]);
  const frameWidth = frame?.width ?? 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d', { willReadFrequently: true }) ?? null;
    const ready = source !== null && context !== null && displayWidth > 0;
    const handle = ready
      ? requestAnimationFrame(() => {
          // Beyond the proxy's own resolution more canvas pixels add colour work, not detail.
          const density = Math.min(
            globalThis.devicePixelRatio,
            Math.max(1, frameWidth / displayWidth),
          );
          const width = Math.round(displayWidth * density);
          const height = Math.round(displayHeight * density);
          if (context.canvas.width !== width || context.canvas.height !== height) {
            context.canvas.width = width;
            context.canvas.height = height;
          }
          paintPreview(context, source, {
            quarterTurns,
            straightenDeg,
            lut: showOriginal ? null : lut,
          });
        })
      : null;
    return () => {
      if (handle !== null) {
        cancelAnimationFrame(handle);
      }
    };
  }, [
    source,
    displayWidth,
    displayHeight,
    frameWidth,
    lut,
    quarterTurns,
    straightenDeg,
    showOriginal,
  ]);

  return (
    <div
      ref={stageRef}
      className="bg-surround relative grid h-full min-h-0 place-items-center overflow-hidden"
    >
      {display === null || frame === null ? (
        <div className="size-10 animate-pulse rounded-full bg-white/5" />
      ) : (
        <div className="relative" style={{ width: display.width, height: display.height }}>
          <canvas ref={canvasRef} aria-hidden="true" className="block size-full" />
          <CropOverlay
            crop={recipe.crop}
            frame={frame}
            ratio={lockedRatio(recipe.aspect, frame)}
            guide={guide}
            onPreview={onCropPreview}
            onCommit={onCropCommit}
          />
          {showOriginal ? (
            <span className="text-2xs text-ink absolute top-3 left-3 rounded bg-black/65 px-2 py-0.5">
              補正前
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}
