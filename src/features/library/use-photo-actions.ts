import { useMemo } from 'react';
import { toast } from 'sonner';

import { attempt, useBackend } from '../../app/backend-context';
import type { GroupId } from '../../bindings/GroupId';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PickStatus } from '../../bindings/PickStatus';

export interface PhotoActions {
  setStatus: (ids: readonly PhotoId[], status: PickStatus) => Promise<void>;
  setRating: (id: PhotoId, rating: number) => Promise<void>;
  move: (ids: readonly PhotoId[], target: GroupId | null) => Promise<GroupId | undefined>;
  split: (groupId: GroupId, at: PhotoId) => Promise<GroupId | undefined>;
  merge: (groupIds: readonly GroupId[]) => Promise<GroupId | undefined>;
  rename: (groupId: GroupId, name: string) => Promise<void>;
  setGroupHidden: (groupId: GroupId, hidden: boolean) => Promise<void>;
  hideGroups: (groupIds: readonly GroupId[]) => Promise<void>;
}

/** Library mutations; failures surface as toasts and the change events refresh the views. */
export function usePhotoActions(): PhotoActions {
  const backend = useBackend();
  return useMemo(
    () => ({
      setStatus: async (ids, status) => {
        if (ids.length > 0) {
          await attempt(backend.invoke('set_photo_status', { photoIds: [...ids], status }));
        }
      },
      setRating: async (id, rating) => {
        await attempt(backend.invoke('set_photo_rating', { photoId: id, rating }));
      },
      move: async (ids, target) => {
        const moved = await attempt(backend.invoke('move_photos', { photoIds: [...ids], target }));
        if (moved !== undefined) {
          toast.success(`${ids.length}枚を移動しました`);
        }
        return moved;
      },
      split: async (groupId, at) => {
        const created = await attempt(backend.invoke('split_group', { groupId, atPhotoId: at }));
        if (created !== undefined) {
          toast.success('グループを分割しました');
        }
        return created;
      },
      merge: async (groupIds) => {
        const merged = await attempt(backend.invoke('merge_groups', { groupIds: [...groupIds] }));
        if (merged !== undefined) {
          toast.success(`${groupIds.length}グループを統合しました`);
        }
        return merged;
      },
      rename: async (groupId, name) => {
        await attempt(backend.invoke('rename_group', { groupId, name }));
      },
      setGroupHidden: async (groupId, hidden) => {
        const done = await attempt(backend.invoke('set_group_hidden', { groupId, hidden }));
        if (done !== undefined) {
          toast.success(hidden ? 'グループを非表示にしました' : 'グループを再表示しました');
        }
      },
      hideGroups: async (groupIds) => {
        const results = await Promise.all(
          groupIds.map((groupId) =>
            attempt(backend.invoke('set_group_hidden', { groupId, hidden: true })),
          ),
        );
        const hidden = results.filter((result) => result !== undefined).length;
        if (hidden > 0) {
          toast.success(`${hidden}グループを非表示にしました`);
        }
      },
    }),
    [backend],
  );
}
