import { useEffect, useEffectEvent, useState } from 'react';

import { describeError } from '../api/backend-error';
import type { AppEvent } from '../bindings/AppEvent';
import { useEventHub } from './backend-context';

/** Coalesces bursts of events (an import emits many) into one refetch. */
const REFETCH_DELAY_MS = 120;

export type QueryState<T> =
  | { status: 'loading'; data: undefined }
  | { status: 'ready'; data: T }
  | { status: 'error'; data: T | undefined; message: string };

type Stored<T> = QueryState<T> & { key: string };

/**
 * Loads `fetcher()` and reloads it when `key` changes or one of `invalidateOn` events arrives.
 * Event refetches keep the previous data on screen; a new key starts from loading.
 */
export function useBackendQuery<T>(
  key: string,
  fetcher: () => Promise<T>,
  invalidateOn: readonly AppEvent['type'][],
): QueryState<T> {
  const hub = useEventHub();
  const [stored, setStored] = useState<Stored<T>>({ key, status: 'loading', data: undefined });
  const fetchLatest = useEffectEvent(fetcher);
  const events = invalidateOn.join(',');

  useEffect(() => {
    let latest = 0;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async (): Promise<void> => {
      latest += 1;
      const mine = latest;
      try {
        const data = await fetchLatest();
        if (!disposed && mine === latest) {
          setStored({ key, status: 'ready', data });
        }
      } catch (error) {
        if (!disposed && mine === latest) {
          setStored((previous) => ({
            key,
            status: 'error',
            data: previous.key === key ? previous.data : undefined,
            message: describeError(error),
          }));
        }
      }
    };
    void load();
    const wanted = new Set(events.split(','));
    const unsubscribe = hub.add((event) => {
      if (!wanted.has(event.type) || timer !== null) {
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        void load();
      }, REFETCH_DELAY_MS);
    });
    return () => {
      disposed = true;
      unsubscribe();
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [hub, key, events]);

  if (stored.key !== key) {
    return { status: 'loading', data: undefined };
  }
  const { key: _key, ...state } = stored;
  return state;
}
