import { createContext, use, useEffect, useEffectEvent, useMemo } from 'react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';

import type { Backend } from '../api/backend';
import { describeError } from '../api/backend-error';
import type { AppEvent } from '../bindings/AppEvent';

type Listener = (event: AppEvent) => void;

/** Fans the single backend event subscription out to every component that needs it. */
export class EventHub {
  readonly #listeners = new Set<Listener>();

  add(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  dispatch(event: AppEvent): void {
    for (const listener of this.#listeners) {
      listener(event);
    }
  }
}

interface BackendContextValue {
  backend: Backend;
  hub: EventHub;
}

const BackendContext = createContext<BackendContextValue | null>(null);

export function BackendProvider({
  backend,
  children,
}: {
  backend: Backend;
  children: ReactNode;
}): React.JSX.Element {
  const value = useMemo(() => ({ backend, hub: new EventHub() }), [backend]);
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | null = null;
    const subscribe = async (): Promise<void> => {
      const unlisten = await value.backend.listen((event) => {
        value.hub.dispatch(event);
      });
      if (disposed) {
        unlisten();
      } else {
        stop = unlisten;
      }
    };
    void subscribe();
    return () => {
      disposed = true;
      stop?.();
    };
  }, [value]);
  return <BackendContext value={value}>{children}</BackendContext>;
}

function useBackendContext(): BackendContextValue {
  const value = use(BackendContext);
  if (value === null) {
    throw new Error('BackendProvider is missing');
  }
  return value;
}

export function useBackend(): Backend {
  return useBackendContext().backend;
}

export function useEventHub(): EventHub {
  return useBackendContext().hub;
}

/** Calls `handler` for every backend event whose type is listed. */
export function useAppEvents(types: readonly AppEvent['type'][], handler: Listener): void {
  const hub = useEventHub();
  const onEvent = useEffectEvent(handler);
  const key = types.join(',');
  useEffect(() => {
    const wanted = new Set(key.split(','));
    return hub.add((event) => {
      if (wanted.has(event.type)) {
        onEvent(event);
      }
    });
  }, [hub, key]);
}

/** Runs a backend action and reports a failure as a toast instead of throwing. */
export async function attempt<T>(action: Promise<T>): Promise<T | undefined> {
  try {
    return await action;
  } catch (error) {
    toast.error(describeError(error));
    return undefined;
  }
}
