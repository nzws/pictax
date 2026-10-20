import { useEffect, useMemo, useRef } from 'react';

import { useElementSize } from '../../app/use-element-size';
import type { Adjustments } from '../../bindings/Adjustments';
import type { CropRect } from '../../bindings/CropRect';
import type { EditRecipe } from '../../bindings/EditRecipe';
import { ColorLut } from '../../lib/color';
import { lockedRatio, orientedSize } from '../../lib/geometry';
import type { Size } from '../../lib/geometry';
import { CropOverlay } from './crop-overlay';
import { drawPreview } from './draw-preview';
import { useProxyImage } from './use-proxy-image';
import type { ProxyImage } from './use-proxy-image';

const STAGE_PADDING = 40;

interface PreviewStageProps {
  url: string | null;
  recipe: EditRecipe;
  /** Before/After: show the photo without colour adjustments. */
  showOriginal: boolean;
  onCropPreview: (crop: CropRect) => void;
  onCropCommit: () => void;
}

/** The two proxy renditions: as decoded, and with the current adjustments. */
interface Renditions {
  original: HTMLCanvasElement;
  adjusted: HTMLCanvasElement;
  /** Adjustments `adjusted` was last computed for. */
  applied: Adjustments | null;
}

function sameAdjustments(left: Adjustments, right: Adjustments): boolean {
  return (
    left.exposure === right.exposure &&
    left.contrast === right.contrast &&
    left.saturation === right.saturation &&
    left.temperature === right.temperature
  );
}

function useRenditions(proxy: ProxyImage | null): Renditions | null {
  return useMemo(() => {
    if (proxy === null) {
      return null;
    }
    const make = (): HTMLCanvasElement => {
      const canvas = document.createElement('canvas');
      canvas.width = proxy.width;
      canvas.height = proxy.height;
      return canvas;
    };
    const original = make();
    original.getContext('2d')?.putImageData(proxy.pixels, 0, 0);
    return { original, adjusted: make(), applied: null };
  }, [proxy]);
}

/** Runs the shared LUT over the proxy, only when the adjustments actually changed. */
function refreshAdjusted(
  renditions: Renditions,
  proxy: ProxyImage,
  adjustments: Adjustments,
): void {
  if (renditions.applied !== null && sameAdjustments(renditions.applied, adjustments)) {
    return;
  }
  const out = new ImageData(proxy.width, proxy.height);
  new ColorLut(adjustments).applyPixels(proxy.pixels.data, out.data);
  renditions.adjusted.getContext('2d')?.putImageData(out, 0, 0);
  renditions.applied = adjustments;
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
 * The photo with the recipe applied, drawn to a canvas from a downscaled proxy. Colour runs
 * through the shared LUT once per adjustment change; geometry is a canvas transform per frame.
 */
export function PreviewStage({
  url,
  recipe,
  showOriginal,
  onCropPreview,
  onCropCommit,
}: PreviewStageProps): React.JSX.Element {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stage = useElementSize(stageRef);
  const proxy = useProxyImage(url);
  const renditions = useRenditions(proxy);
  const frame = proxy === null ? null : orientedSize(proxy, recipe.quarterTurns);
  const display = fitFrame(frame, stage);
  const displayWidth = display?.width ?? 0;
  const displayHeight = display?.height ?? 0;
  const { adjustments, quarterTurns, straightenDeg } = recipe;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ready = proxy !== null && renditions !== null && canvas !== null && displayWidth > 0;
    const handle = ready
      ? requestAnimationFrame(() => {
          if (!showOriginal) {
            refreshAdjusted(renditions, proxy, adjustments);
          }
          const ratio = globalThis.devicePixelRatio;
          const width = Math.round(displayWidth * ratio);
          const height = Math.round(displayHeight * ratio);
          if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
          }
          drawPreview(canvas, showOriginal ? renditions.original : renditions.adjusted, {
            quarterTurns,
            straightenDeg,
          });
        })
      : null;
    return () => {
      if (handle !== null) {
        cancelAnimationFrame(handle);
      }
    };
  }, [
    proxy,
    renditions,
    displayWidth,
    displayHeight,
    adjustments,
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
