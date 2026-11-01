import { useRef, useState } from 'react';

import { attempt, useBackend } from '../../app/backend-context';
import type { Draft } from '../../bindings/Draft';
import type { LocationId } from '../../bindings/LocationId';
import type { PostLocation } from '../../bindings/PostLocation';

export interface DraftLocation {
  location: PostLocation | null;
  /** Sets or clears the location, after any change still being written. */
  choose: (id: LocationId | null) => Promise<void>;
  /** Resolves once every chosen location has been written. */
  settled: () => Promise<void>;
}

/** The draft's location, written through `set_draft_location` one change at a time. */
export function useDraftLocation(draft: Draft): DraftLocation {
  const backend = useBackend();
  const [location, setLocation] = useState(draft.location);
  const tail = useRef<Promise<void>>(Promise.resolve());

  const write = async (previous: Promise<void>, id: LocationId | null): Promise<void> => {
    await previous;
    const saved = await attempt(
      backend.invoke('set_draft_location', { draftId: draft.id, locationId: id }),
    );
    if (saved !== undefined) {
      setLocation(saved.location);
    }
  };

  return {
    location,
    choose: (id) => {
      tail.current = write(tail.current, id);
      return tail.current;
    },
    settled: () => tail.current,
  };
}
