import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { firstOf } from '../../test/first-of';
import { renderApp } from '../../test/render-app';

function sizeBoxes(): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 1000, height: 500 }),
  );
}

function load(image: HTMLElement): HTMLElement {
  Object.defineProperty(image, 'naturalWidth', { value: 4000 });
  Object.defineProperty(image, 'naturalHeight', { value: 2000 });
  fireEvent.load(image);
  return image;
}

function scaleOf(image: HTMLElement): number {
  return Number(/scale\((?<scale>[\d.]+)\)/u.exec(image.style.transform)?.groups?.['scale']);
}

function wheel(image: HTMLElement, deltaY: number): void {
  image.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }));
}

async function paneImages(): Promise<[HTMLElement, HTMLElement]> {
  const panes = await screen.findAllByRole('button', { name: /^DSC\d+\.\w+、/u });
  const images = panes.map((pane) =>
    load(firstOf(within(pane).getAllByRole('presentation', { hidden: true }))),
  );
  const [left, right] = images;
  if (left === undefined || right === undefined) {
    throw new Error('expected two panes');
  }
  return [left, right];
}

describe('compare zoom', () => {
  it('zooms every pane together, and the 100% view on its own', async () => {
    const { user } = await renderApp();
    await user.click(screen.getByRole('button', { name: /^DSC01001\./u }));
    sizeBoxes();
    await user.keyboard('{Enter}');

    const [left, right] = await paneImages();
    await waitFor(() => {
      expect(scaleOf(right)).toBe(0.25);
    });
    wheel(left, -200);
    await waitFor(() => {
      expect(scaleOf(left)).toBeGreaterThan(0.25);
    });
    expect(scaleOf(right)).toBe(scaleOf(left));

    await user.keyboard(' ');
    const actual = load(await screen.findByAltText(/（100%表示）$/u));
    await waitFor(() => {
      expect(scaleOf(actual)).toBe(1);
    });
    wheel(actual, -200);
    await waitFor(() => {
      expect(scaleOf(actual)).toBeGreaterThan(1);
    });
    fireEvent.doubleClick(actual);
    await waitFor(() => {
      expect(scaleOf(actual)).toBe(1);
    });

    await user.keyboard('{Escape}');
    const [again] = await paneImages();
    await waitFor(() => {
      expect(scaleOf(again)).toBe(0.25);
    });
    vi.restoreAllMocks();
  });
});
