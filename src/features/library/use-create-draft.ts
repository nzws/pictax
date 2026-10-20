import { useCallback } from 'react';
import { toast } from 'sonner';

import { attempt, useBackend } from '../../app/backend-context';
import { useApp } from '../../app/store';
import type { PhotoId } from '../../bindings/PhotoId';
import { LIMITS } from '../../lib/caption';

/** Creates a 4:5 draft from photos and opens it in the composer. */
export function useCreateDraft(): (title: string, photoIds: readonly PhotoId[]) => Promise<void> {
  const backend = useBackend();
  const navigate = useApp((state) => state.navigate);
  return useCallback(
    async (title, photoIds) => {
      if (photoIds.length === 0) {
        toast('採用した写真がありません。P キーで採用してから作成してください。');
        return;
      }
      const draft = await attempt(
        backend.invoke('create_draft', { title, aspect: 'portrait', photoIds: [...photoIds] }),
      );
      if (draft === undefined) {
        return;
      }
      if (photoIds.length > LIMITS.carouselMaxItems) {
        toast.warning(
          `カルーセルは${LIMITS.carouselMaxItems}枚までです。下書きで枚数を減らしてください。`,
        );
      }
      navigate({ kind: 'composer', draftId: draft.id });
    },
    [backend, navigate],
  );
}
