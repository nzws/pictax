import type { Virtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

import type { ScrollAnchor } from '../../app/store';
import type { PhotoId } from '../../bindings/PhotoId';
import type { GridLayout } from '../../lib/grid-layout';

interface ListRestore {
  /** Where this list was when the user left it, if they have been here before. */
  anchor: ScrollAnchor | undefined;
  /** Records where the list is now; called on every scroll frame, must stay cheap. */
  remember: (anchor: ScrollAnchor) => void;
  /** The focused photo the user left this list with. */
  focus: PhotoId | null;
}

/**
 * The topmost photo row that is at least half visible and how far it is scrolled past its top.
 * Kept as a photo and a fraction of the row rather than a pixel offset, so a different thumbnail
 * size or window width lands on the same photos.
 */
export function anchorAt(
  layout: GridLayout,
  virtualizer: Virtualizer<HTMLDivElement, Element>,
): ScrollAnchor | null {
  const offset = virtualizer.scrollOffset ?? 0;
  for (const item of virtualizer.getVirtualItems()) {
    const row = layout.rows[item.index];
    if (row?.kind === 'photos' && item.start + item.size / 2 >= offset) {
      const [photoId] = row.ids;
      return photoId === undefined
        ? null
        : { photoId, rowFraction: (offset - item.start) / item.size };
    }
  }
  return null;
}

/**
 * Brings a list back to where the user left it: the same photos at the top, and keyboard focus
 * on the photo they had focused. Both wait until the photos have loaded. Focus restoration is
 * dropped as soon as the user focuses something else or the selection moves, so it never
 * takes focus away from a control the user is using.
 */
export function useListRestore(
  restore: ListRestore,
  grid: {
    layout: GridLayout;
    virtualizer: Virtualizer<HTMLDivElement, Element>;
    scrollRef: RefObject<HTMLDivElement | null>;
    /** The selection's focus now. */
    focus: PhotoId | null;
  },
): void {
  const { layout, virtualizer, scrollRef, focus } = grid;
  const pendingAnchor = useRef(restore.anchor);
  useEffect(() => {
    const anchor = pendingAnchor.current;
    if (anchor === undefined || layout.order.length === 0) {
      return;
    }
    pendingAnchor.current = undefined;
    const row = layout.place.get(anchor.photoId)?.row;
    const item = row === undefined ? undefined : virtualizer.measurementsCache[row];
    if (item !== undefined) {
      virtualizer.scrollToOffset(Math.max(0, item.start + anchor.rowFraction * item.size));
    }
  }, [layout, virtualizer]);

  const pendingFocus = useRef(restore.focus);
  useEffect(() => {
    const id = pendingFocus.current;
    if (id === null) {
      return;
    }
    const active = document.activeElement;
    const userMovedOn =
      focus !== id ||
      (active !== null && active !== document.body && scrollRef.current?.contains(active) !== true);
    if (userMovedOn) {
      pendingFocus.current = null;
      return;
    }
    if (document.querySelector('[role="dialog"], [role="alertdialog"]') !== null) {
      return;
    }
    const cell = scrollRef.current?.querySelector<HTMLElement>(`[data-photo-id="${id}"]`);
    if (cell !== null && cell !== undefined) {
      pendingFocus.current = null;
      cell.focus({ preventScroll: true });
    }
  });
}
