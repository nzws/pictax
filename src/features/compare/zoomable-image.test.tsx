import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { FIT_VIEW } from '../../lib/zoom';
import type { ZoomView } from '../../lib/zoom';
import { ZoomableImage } from './zoomable-image';

function sizeBoxes(): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 1000, height: 500 }),
  );
}

function loadImage(image: HTMLElement): void {
  Object.defineProperty(image, 'naturalWidth', { value: 4000 });
  Object.defineProperty(image, 'naturalHeight', { value: 2000 });
  fireEvent.load(image);
}

describe('zoomable image', () => {
  it('zooms in on the wheel without scrolling the page', () => {
    sizeBoxes();
    const onViewChange = vi.fn<(view: ZoomView) => void>();
    render(
      <ZoomableImage
        src="photo.jpg"
        alt="写真"
        view={FIT_VIEW}
        resetView={FIT_VIEW}
        onViewChange={onViewChange}
      />,
    );
    const image = screen.getByAltText('写真');
    loadImage(image);

    const wheel = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    image.dispatchEvent(wheel);

    expect(wheel.defaultPrevented).toBe(true);
    expect(onViewChange.mock.lastCall?.[0].scale).toBeGreaterThan(0.25);
    vi.restoreAllMocks();
  });

  it('draws the image at the view’s scale and resets on double-click', () => {
    sizeBoxes();
    const onViewChange = vi.fn<(view: ZoomView) => void>();
    render(
      <ZoomableImage
        src="photo.jpg"
        alt="写真"
        view={{ scale: 1, cx: 0.5, cy: 0.5 }}
        resetView={FIT_VIEW}
        onViewChange={onViewChange}
      />,
    );
    const image = screen.getByAltText('写真');
    loadImage(image);

    expect(image.style.transform).toBe('translate(-1500px, -750px) scale(1)');

    fireEvent.doubleClick(image);
    expect(onViewChange).toHaveBeenCalledWith(FIT_VIEW);
    vi.restoreAllMocks();
  });
});
