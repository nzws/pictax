import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Vitest globals are off, so Testing Library cannot register its own unmount between tests.
afterEach(() => {
  cleanup();
});

// The jsdom environment has no layout. Give elements a desktop-sized box so the virtualized
// grid renders rows,
// and stub the observers and scrolling APIs the UI calls.
const VIEWPORT = { width: 1200, height: 800 };

class StubResizeObserver {
  readonly #notify: ResizeObserverCallback;

  constructor(notify: ResizeObserverCallback) {
    this.#notify = notify;
  }

  observe(): void {
    this.#notify([], this);
  }

  unobserve(): void {
    // Nothing is tracked.
  }

  disconnect(): void {
    // Nothing is tracked.
  }
}

globalThis.ResizeObserver = StubResizeObserver;

Object.defineProperties(HTMLElement.prototype, {
  getBoundingClientRect: {
    configurable: true,
    value: () => DOMRect.fromRect({ x: 0, y: 0, ...VIEWPORT }),
  },
  offsetWidth: { configurable: true, get: () => VIEWPORT.width },
  offsetHeight: { configurable: true, get: () => VIEWPORT.height },
  clientWidth: { configurable: true, get: () => VIEWPORT.width },
  clientHeight: { configurable: true, get: () => VIEWPORT.height },
});

Element.prototype.scrollIntoView = function scrollIntoView(): void {
  // No layout to scroll.
};
Element.prototype.scrollTo = function scrollTo(): void {
  // No layout to scroll.
};
Element.prototype.setPointerCapture = function setPointerCapture(): void {
  // Pointer events in tests are dispatched straight at their target.
};
Element.prototype.releasePointerCapture = function releasePointerCapture(): void {
  // Nothing was captured.
};
Element.prototype.hasPointerCapture = function hasPointerCapture(): boolean {
  return false;
};
