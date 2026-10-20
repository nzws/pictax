import type { EditRecipe } from '../../bindings/EditRecipe';

/** What a generated stand-in photo looks like: a sky, a sun or moon, and two ridgelines. */
export interface Scene {
  skyTop: string;
  skyBottom: string;
  far: string;
  near: string;
  glow: string;
  /** 0..1 height of the horizon from the top. */
  horizon: number;
  /** Optional aurora band for night scenes. */
  aurora: string | null;
}

export interface Shot {
  scene: Scene;
  width: number;
  height: number;
  /** Per-shot variation so similar shots in a group are not identical. */
  seed: number;
}

interface Ridge {
  viewWidth: number;
  base: number;
  amplitude: number;
  phase: number;
}

function ridge({ viewWidth, base, amplitude, phase }: Ridge): string {
  const points: string[] = [];
  const steps = 12;
  for (let i = 0; i <= steps; i += 1) {
    const x = (viewWidth * i) / steps;
    const y =
      base - amplitude * (Math.sin(i * 0.9 + phase) * 0.6 + Math.sin(i * 2.3 + phase * 1.7) * 0.4);
    points.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return `M0 ${base + 400} L${points.join(' L')} L${viewWidth} ${base + 400} Z`;
}

/** An SVG of the shot, rasterized by the browser at `longEdge` pixels on the long side. */
export function shotSvg(shot: Shot, longEdge: number): string {
  const { scene, seed } = shot;
  const landscape = shot.width >= shot.height;
  const viewWidth = landscape ? 600 : 400;
  const viewHeight = landscape ? 400 : 600;
  const scale = longEdge / Math.max(shot.width, shot.height);
  const pixelWidth = Math.round(shot.width * scale);
  const pixelHeight = Math.round(shot.height * scale);
  const horizon = viewHeight * (scene.horizon + ((seed % 7) - 3) * 0.012);
  const sunX = viewWidth * (0.2 + ((seed * 37) % 60) / 100);
  const sunY = horizon * (0.35 + ((seed * 13) % 30) / 100);
  const aurora =
    scene.aurora === null
      ? ''
      : `<path d="M-20 ${horizon * 0.5} C ${viewWidth * 0.3} ${horizon * 0.15}, ${viewWidth * 0.6} ${horizon * 0.75}, ${viewWidth + 20} ${horizon * 0.3}" stroke="${scene.aurora}" stroke-width="${38 + (seed % 5) * 6}" fill="none" opacity="0.55" filter="url(#b)"/>`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pixelWidth}" height="${pixelHeight}" viewBox="0 0 ${viewWidth} ${viewHeight}" preserveAspectRatio="none">`,
    '<defs>',
    `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${scene.skyTop}"/><stop offset="1" stop-color="${scene.skyBottom}"/></linearGradient>`,
    `<radialGradient id="g"><stop offset="0" stop-color="${scene.glow}" stop-opacity="0.95"/><stop offset="1" stop-color="${scene.glow}" stop-opacity="0"/></radialGradient>`,
    '<filter id="b"><feGaussianBlur stdDeviation="10"/></filter>',
    '</defs>',
    `<rect width="${viewWidth}" height="${viewHeight}" fill="url(#s)"/>`,
    aurora,
    `<circle cx="${sunX}" cy="${sunY}" r="${viewWidth * 0.22}" fill="url(#g)"/>`,
    `<circle cx="${sunX}" cy="${sunY}" r="${viewWidth * 0.035}" fill="${scene.glow}"/>`,
    `<path d="${ridge({ viewWidth, base: horizon, amplitude: 26, phase: seed * 0.7 })}" fill="${scene.far}"/>`,
    `<path d="${ridge({ viewWidth, base: horizon + viewHeight * 0.12, amplitude: 18, phase: seed * 1.3 + 2 })}" fill="${scene.near}"/>`,
    '</svg>',
  ].join('');
}

/**
 * A stand-in for `edit::render`: the shot cropped to `ratio` (width / height) with the recipe's
 * exposure, contrast and saturation as CSS filters.
 */
export function renderedSvg(
  shot: Shot,
  recipe: EditRecipe,
  { ratio, width }: { ratio: number; width: number },
): string {
  const height = Math.max(1, Math.round(width / ratio));
  const { exposure, contrast, saturation } = recipe.adjustments;
  const filter = `brightness(${2 ** exposure}) contrast(${1 + contrast / 100}) saturate(${1 + saturation / 100})`;
  // Cover the output with the whole shot at its own proportions, centred, like a centred crop.
  const cover = Math.max(width / shot.width, height / shot.height);
  const shotWidth = shot.width * cover;
  const shotHeight = shot.height * cover;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<image href="${svgDataUrl(shotSvg(shot, Math.max(shotWidth, shotHeight)))}" x="${(width - shotWidth) / 2}" y="${(height - shotHeight) / 2}" width="${shotWidth}" height="${shotHeight}" preserveAspectRatio="none" style="filter:${filter}"/>`,
    '</svg>',
  ].join('');
}

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
