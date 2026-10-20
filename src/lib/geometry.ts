import type { Aspect } from '../bindings/Aspect';
import type { CropAspect } from '../bindings/CropAspect';
import type { CropRect } from '../bindings/CropRect';
import type { EditRecipe } from '../bindings/EditRecipe';
import { unreachable } from './unreachable';

// Geometry shared by the editor preview and the Rust export. The upright source W×H turns
// clockwise `quarterTurns` times into the frame W'×H'. Straightening rotates the image about
// the frame centre and scales it up by the smallest factor that leaves no empty corners.
// The crop rect is normalized (0..1) within that W'×H' frame.

export interface Size {
  width: number;
  height: number;
}

export const ASPECT_RATIO: Record<Aspect, number> = {
  portrait: 4 / 5,
  square: 1,
  landscape: 1.91,
};

export const FULL_CROP: CropRect = { x: 0, y: 0, width: 1, height: 1 };

/** Smallest crop edge, as a fraction of the shorter frame edge. */
const MIN_CROP_FRACTION = 0.05;

export function orientedSize(source: Size, quarterTurns: number): Size {
  return quarterTurns % 2 === 0 ? source : { width: source.height, height: source.width };
}

export function straightenScale(frame: Size, degrees: number): number {
  const radians = (Math.abs(degrees) * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const { width, height } = frame;
  return Math.max((width * cos + height * sin) / width, (width * sin + height * cos) / height);
}

/** Pixel width/height ratio the crop must keep, or null when it is unconstrained. */
export function lockedRatio(aspect: CropAspect, frame: Size): number | null {
  switch (aspect.kind) {
    case 'original': {
      return frame.width / frame.height;
    }
    case 'free': {
      return null;
    }
    case 'fixed': {
      return ASPECT_RATIO[aspect.aspect];
    }
    default: {
      return unreachable(aspect);
    }
  }
}

/** Largest centred rect of `ratio` that fits the frame; the full frame when unconstrained. */
export function defaultCrop(frame: Size, ratio: number | null): CropRect {
  if (ratio === null) {
    return FULL_CROP;
  }
  const frameRatio = frame.width / frame.height;
  if (frameRatio > ratio) {
    const width = (ratio * frame.height) / frame.width;
    return { x: (1 - width) / 2, y: 0, width, height: 1 };
  }
  const height = frame.width / ratio / frame.height;
  return { x: 0, y: (1 - height) / 2, width: 1, height };
}

export function cropPixelRatio(crop: CropRect, frame: Size): number {
  return (crop.width * frame.width) / (crop.height * frame.height);
}

/** Pixel size of the cropped output. */
export function cropPixelSize(crop: CropRect, frame: Size): Size {
  return { width: crop.width * frame.width, height: crop.height * frame.height };
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

export function moveCrop(crop: CropRect, dx: number, dy: number): CropRect {
  return {
    ...crop,
    x: clamp(crop.x + dx, 0, 1 - crop.width),
    y: clamp(crop.y + dy, 0, 1 - crop.height),
  };
}

export type CropHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const CROP_HANDLES: readonly CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export interface CropDrag {
  handle: CropHandle;
  /** Pointer movement in normalized frame units. */
  dx: number;
  dy: number;
  frame: Size;
  /** Pixel ratio to keep, or null for a free crop. */
  ratio: number | null;
}

/** Which end of one axis a handle drags. */
type Side = 'start' | 'end' | 'none';

/** One axis of the crop in frame pixels. */
interface Span {
  start: number;
  end: number;
  limit: number;
}

function sideOf(handle: CropHandle, start: 'w' | 'n', end: 'e' | 's'): Side {
  if (handle.includes(start)) {
    return 'start';
  }
  return handle.includes(end) ? 'end' : 'none';
}

/** A handle drag projected onto one axis. */
interface AxisDrag {
  span: Span;
  side: Side;
  delta: number;
}

function dragFree({ span, side, delta }: AxisDrag, min: number): Span {
  if (side === 'start') {
    return { ...span, start: clamp(span.start + delta, 0, span.end - min) };
  }
  if (side === 'end') {
    return { ...span, end: clamp(span.end + delta, span.start + min, span.limit) };
  }
  return span;
}

function proposedLength({ span, side, delta }: AxisDrag): number {
  const length = span.end - span.start;
  if (side === 'start') {
    return length - delta;
  }
  return side === 'end' ? length + delta : length;
}

function maxLength(span: Span, side: Side): number {
  if (side === 'start') {
    return span.end;
  }
  if (side === 'end') {
    return span.limit - span.start;
  }
  const centre = (span.start + span.end) / 2;
  return 2 * Math.min(centre, span.limit - centre);
}

/** Keeps the far end (or the centre, for an untouched axis) fixed at the new length. */
function anchored(span: Span, side: Side, length: number): Span {
  if (side === 'start') {
    return { ...span, start: span.end - length };
  }
  if (side === 'end') {
    return { ...span, end: span.start + length };
  }
  const centre = (span.start + span.end) / 2;
  return { ...span, start: centre - length / 2, end: centre + length / 2 };
}

function lockedWidth(horizontal: AxisDrag, vertical: AxisDrag, ratio: number): number {
  const width = proposedLength(horizontal);
  const height = proposedLength(vertical);
  if (horizontal.side !== 'none' && vertical.side !== 'none') {
    return Math.max(width, height * ratio);
  }
  return horizontal.side === 'none' ? height * ratio : width;
}

/**
 * Drags one crop handle. With a ratio, the opposite corner (or edge centre) stays put and
 * the rect keeps that pixel ratio inside the frame.
 */
export function resizeCrop(crop: CropRect, drag: CropDrag): CropRect {
  const { frame, handle, ratio } = drag;
  const min = MIN_CROP_FRACTION * Math.min(frame.width, frame.height);
  const xSpan: Span = {
    start: crop.x * frame.width,
    end: (crop.x + crop.width) * frame.width,
    limit: frame.width,
  };
  const ySpan: Span = {
    start: crop.y * frame.height,
    end: (crop.y + crop.height) * frame.height,
    limit: frame.height,
  };
  const horizontal: AxisDrag = {
    span: xSpan,
    side: sideOf(handle, 'w', 'e'),
    delta: drag.dx * frame.width,
  };
  const vertical: AxisDrag = {
    span: ySpan,
    side: sideOf(handle, 'n', 's'),
    delta: drag.dy * frame.height,
  };

  let xNext = dragFree(horizontal, min);
  let yNext = dragFree(vertical, min);
  if (ratio !== null) {
    const widest = Math.min(
      maxLength(xSpan, horizontal.side),
      maxLength(ySpan, vertical.side) * ratio,
    );
    const smallest = Math.min(Math.max(min, min * ratio), widest);
    const width = clamp(lockedWidth(horizontal, vertical, ratio), smallest, widest);
    xNext = anchored(xSpan, horizontal.side, width);
    yNext = anchored(ySpan, vertical.side, width / ratio);
  }
  const x = clamp(xNext.start / frame.width, 0, 1);
  const y = clamp(yNext.start / frame.height, 0, 1);
  return {
    x,
    y,
    width: clamp((xNext.end - xNext.start) / frame.width, 0, 1 - x),
    height: clamp((yNext.end - yNext.start) / frame.height, 0, 1 - y),
  };
}

/** Turns the recipe a quarter clockwise (+1) or counter-clockwise (-1), re-fitting the crop. */
export function turnRecipe(recipe: EditRecipe, source: Size, direction: 1 | -1): EditRecipe {
  const quarterTurns = (recipe.quarterTurns + direction + 4) % 4;
  const frame = orientedSize(source, quarterTurns);
  return { ...recipe, quarterTurns, crop: defaultCrop(frame, lockedRatio(recipe.aspect, frame)) };
}

export function withAspect(recipe: EditRecipe, aspect: CropAspect, source: Size): EditRecipe {
  const frame = orientedSize(source, recipe.quarterTurns);
  const crop =
    aspect.kind === 'free' ? recipe.crop : defaultCrop(frame, lockedRatio(aspect, frame));
  return { ...recipe, aspect, crop };
}

export function sameAspect(left: CropAspect, right: CropAspect): boolean {
  if (left.kind === 'fixed' && right.kind === 'fixed') {
    return left.aspect === right.aspect;
  }
  return left.kind === right.kind;
}
