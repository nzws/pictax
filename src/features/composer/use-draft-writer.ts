import { useCallback, useEffect, useRef } from 'react';

import { attempt, useBackend } from '../../app/backend-context';
import type { DraftId } from '../../bindings/DraftId';
import type { DraftPatch } from '../../bindings/DraftPatch';
import type { PhotoId } from '../../bindings/PhotoId';

const SAVE_DELAY_MS = 500;

/** Draft edits not yet stored: field changes for `update_draft`, the item order for `set_draft_items`. */
interface DraftChange {
  patch: DraftPatch;
  items: readonly PhotoId[] | null;
}

const NO_CHANGE: DraftChange = { patch: {}, items: null };

function merge(older: DraftChange, newer: Partial<DraftChange>): DraftChange {
  return {
    patch: { ...older.patch, ...newer.patch },
    items: newer.items ?? older.items,
  };
}

export interface DraftWriter {
  /** Records a change; `later` waits for a pause in typing before sending it. */
  change: (change: Partial<DraftChange>, timing: 'now' | 'later') => void;
  /** Sends every recorded change after the writes in flight; true when all of them are stored. */
  flush: () => Promise<boolean>;
}

/**
 * Writes a draft's edits one at a time, in order. A failed write puts its change back under
 * anything newer, so the next write retries it and nothing typed is lost.
 */
export function useDraftWriter(draftId: DraftId): DraftWriter {
  const backend = useBackend();
  const pending = useRef<DraftChange>(NO_CHANGE);
  const tail = useRef<Promise<boolean>>(Promise.resolve(true));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const send = useCallback(async (): Promise<boolean> => {
    const { patch, items } = pending.current;
    pending.current = NO_CHANGE;
    const patchStored =
      Object.keys(patch).length === 0 ||
      (await attempt(backend.invoke('update_draft', { draftId, patch }))) !== undefined;
    const itemsStored =
      items === null ||
      (await attempt(backend.invoke('set_draft_items', { draftId, photoIds: [...items] }))) !==
        undefined;
    if (!patchStored || !itemsStored) {
      const failed = { patch: patchStored ? {} : patch, items: itemsStored ? null : items };
      pending.current = merge(failed, pending.current);
    }
    return patchStored && itemsStored;
  }, [backend, draftId]);

  const flush = useCallback((): Promise<boolean> => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const previous = tail.current;
    const next = (async (): Promise<boolean> => {
      await previous;
      return send();
    })();
    tail.current = next;
    return next;
  }, [send]);

  useEffect(
    () => () => {
      void flush();
    },
    [flush],
  );

  return {
    change: (change, timing) => {
      pending.current = merge(pending.current, change);
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      if (timing === 'now') {
        void flush();
      } else {
        timer.current = setTimeout(() => {
          void flush();
        }, SAVE_DELAY_MS);
      }
    },
    flush,
  };
}
