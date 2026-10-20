import { useEffect, useState } from 'react';

/** Long edge of the in-memory proxy the preview adjusts; keeps a slider drag under a frame. */
export const PROXY_LONG_EDGE = 1600;

export interface ProxyImage {
  width: number;
  height: number;
  /** Untouched proxy pixels, the input to every colour pass. */
  pixels: ImageData;
}

async function decodeProxy(url: string): Promise<ProxyImage | null> {
  const image = new Image();
  if (!url.startsWith('data:')) {
    // The asset protocol answers with CORS headers; without this the canvas is tainted.
    image.crossOrigin = 'anonymous';
  }
  image.decoding = 'async';
  image.src = url;
  await image.decode();
  const scale = Math.min(1, PROXY_LONG_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) {
    return null;
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);
  return { width, height, pixels: context.getImageData(0, 0, width, height) };
}

/** Decodes `url` once and downsamples it to the proxy size. */
export function useProxyImage(url: string | null): ProxyImage | null {
  const [proxy, setProxy] = useState<ProxyImage | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = async (source: string): Promise<void> => {
      try {
        const decoded = await decodeProxy(source);
        if (!cancelled) {
          setProxy(decoded);
        }
      } catch (error) {
        console.error('preview failed to load', error);
      }
    };
    if (url !== null) {
      void load(url);
    }
    return () => {
      cancelled = true;
    };
  }, [url]);
  return proxy;
}
