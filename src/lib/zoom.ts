/**
 * Zoom and pan of a photo inside a viewport, shared by every compare pane so they stay aligned.
 * `scale` is displayed pixels per preview pixel; `cx, cy` are the image fractions (0–1) at the
 * viewport centre. Fractions rather than pixels let panes of different sizes show the same spot.
 */
export interface ZoomView {
  scale: number | 'fit';
  cx: number;
  cy: number;
}

export const FIT_VIEW: ZoomView = { scale: 'fit', cx: 0.5, cy: 0.5 };
export const ACTUAL_VIEW: ZoomView = { scale: 1, cx: 0.5, cy: 0.5 };
export const MAX_SCALE = 4;

/** The viewport and the preview's natural size, in px. */
export interface Frame {
  viewW: number;
  viewH: number;
  imageW: number;
  imageH: number;
}

export function fitScale(frame: Frame): number {
  return Math.min(frame.viewW / frame.imageW, frame.viewH / frame.imageH);
}

function effectiveScale(view: ZoomView, frame: Frame): number {
  const fit = fitScale(frame);
  return view.scale === 'fit' ? fit : Math.max(view.scale, fit);
}

/** The centre fraction, kept where the image still covers the viewport on that axis. */
function clampCentre(centre: number, viewLength: number, imageLength: number): number {
  if (imageLength <= viewLength) {
    return 0.5;
  }
  const margin = viewLength / (2 * imageLength);
  return Math.min(1 - margin, Math.max(margin, centre));
}

function offset(centre: number, viewLength: number, imageLength: number): number {
  return viewLength / 2 - clampCentre(centre, viewLength, imageLength) * imageLength;
}

/** The scale to draw at and the image's top-left corner in the viewport. */
export function resolve(view: ZoomView, frame: Frame): { scale: number; x: number; y: number } {
  const scale = effectiveScale(view, frame);
  return {
    scale,
    x: offset(view.cx, frame.viewW, frame.imageW * scale),
    y: offset(view.cy, frame.viewH, frame.imageH * scale),
  };
}

/** Scales by `factor` around viewport pixel (x, y), between fit and `MAX_SCALE`. */
export function zoomAt(
  view: ZoomView,
  frame: Frame,
  { factor, x: px, y: py }: { factor: number; x: number; y: number },
): ZoomView {
  const from = resolve(view, frame);
  const fit = fitScale(frame);
  const scale = Math.min(MAX_SCALE, from.scale * factor);
  if (scale <= fit) {
    return FIT_VIEW;
  }
  const pointU = (px - from.x) / (from.scale * frame.imageW);
  const pointV = (py - from.y) / (from.scale * frame.imageH);
  const width = frame.imageW * scale;
  const height = frame.imageH * scale;
  return {
    scale,
    cx: clampCentre((frame.viewW / 2 - px) / width + pointU, frame.viewW, width),
    cy: clampCentre((frame.viewH / 2 - py) / height + pointV, frame.viewH, height),
  };
}

/** Moves the image by (dx, dy) screen px; a fitted image does not move. */
export function panBy(
  view: ZoomView,
  frame: Frame,
  { dx, dy }: { dx: number; dy: number },
): ZoomView {
  if (view.scale === 'fit') {
    return view;
  }
  const scale = effectiveScale(view, frame);
  const width = frame.imageW * scale;
  const height = frame.imageH * scale;
  return {
    scale: view.scale,
    // Start from what this pane shows: another pane may have moved the shared centre past
    // where this one can follow.
    cx: clampCentre(clampCentre(view.cx, frame.viewW, width) - dx / width, frame.viewW, width),
    cy: clampCentre(clampCentre(view.cy, frame.viewH, height) - dy / height, frame.viewH, height),
  };
}

/** How much one wheel event scales by; a trackpad pinch arrives as a wheel with Control held. */
export function wheelFactor(deltaY: number, pinch: boolean): number {
  return Math.exp(-deltaY * (pinch ? 0.01 : 0.002));
}
