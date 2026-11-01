import { useCallback, useEffect, useMemo, useState } from 'react';

import { attempt, useBackend } from '../../app/backend-context';
import { SHORTCUTS } from '../../app/shortcuts';
import { scopeFilter, scopeKey, useApp } from '../../app/store';
import type { Scope } from '../../app/store';
import { useBackendQuery } from '../../app/use-backend-query';
import type { GroupId } from '../../bindings/GroupId';
import type { GroupSummary } from '../../bindings/GroupSummary';
import type { LibraryRoot } from '../../bindings/LibraryRoot';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import { folderName, formatCount, formatDay } from '../../lib/format';
import type { GridLayout, SectionInfo } from '../../lib/grid-layout';
import { prune, targets as selectionTargets } from '../../lib/selection';
import { unreachable } from '../../lib/unreachable';
import { Button } from '../../ui/button';
import { Segmented } from '../../ui/segmented';
import { EmptyLibrary } from './empty-library';
import { Inspector } from './inspector';
import { PhotoGrid } from './photo-grid';
import { RenameGroupDialog } from './rename-group-dialog';
import { Sidebar } from './sidebar';
import { useCreateDraft } from './use-create-draft';
import { useLibraryHotkeys } from './use-library-hotkeys';
import { usePhotoActions } from './use-photo-actions';

/** Stable while loading, so memoized layouts do not rebuild every render. */
const NO_PHOTOS: PhotoSummary[] = [];

const CELL_SIZES = { s: 112, m: 168, l: 248 } as const;
type CellSize = keyof typeof CELL_SIZES;

const CELL_OPTIONS = [
  { value: 's', label: '小', title: 'サムネイル小' },
  { value: 'm', label: '中', title: 'サムネイル中' },
  { value: 'l', label: '大', title: 'サムネイル大' },
] as const;

function scopeTitle(
  scope: Scope,
  groups: readonly GroupSummary[],
  roots: readonly LibraryRoot[],
): string {
  switch (scope.kind) {
    case 'all': {
      return 'すべての写真';
    }
    case 'picked': {
      return '採用した写真';
    }
    case 'unhandled': {
      return '未対応';
    }
    case 'day': {
      return formatDay(scope.day);
    }
    case 'root': {
      return folderName(roots.find((root) => root.id === scope.rootId)?.path ?? 'フォルダ');
    }
    case 'group': {
      return groups.find((group) => group.id === scope.groupId)?.name ?? 'グループ';
    }
    default: {
      return unreachable(scope);
    }
  }
}

function usePhotos(scope: Scope): { photos: PhotoSummary[]; loading: boolean } {
  const backend = useBackend();
  const query = useBackendQuery(
    `photos:${JSON.stringify(scope)}`,
    () => backend.invoke('list_photos', { filter: scopeFilter(scope) }),
    // A queued or cancelled job changes what is left to deal with.
    (event) =>
      event.type === 'photosChanged' ||
      event.type === 'groupsChanged' ||
      (scope.kind === 'unhandled' && event.type === 'jobChanged'),
  );
  return { photos: query.data ?? NO_PHOTOS, loading: query.status === 'loading' };
}

function useSections(scope: Scope): {
  sections: ReadonlyMap<GroupId, SectionInfo> | null;
  recommended: ReadonlySet<PhotoId>;
} {
  const groups = useApp((state) => state.groups);
  const sections = useMemo(
    () =>
      scope.kind === 'group'
        ? null
        : new Map(
            groups.map((group) => [group.id, { name: group.name, pickedCount: group.pickedCount }]),
          ),
    [scope.kind, groups],
  );
  const recommended = useMemo(
    () => new Set(groups.flatMap((group) => group.recommendedPhotoId ?? [])),
    [groups],
  );
  return { sections, recommended };
}

/** Hides a group from the unhandled list, or shows a hidden one there again. */
function HideGroupButton({ group }: { group: GroupSummary | undefined }): React.JSX.Element | null {
  const backend = useBackend();
  if (group === undefined) {
    return null;
  }
  const label = group.hidden ? 'このグループを再表示' : 'このグループを非表示';
  return (
    <Button
      size="sm"
      tone="quiet"
      icon={group.hidden ? 'eyeOff' : 'eye'}
      aria-label={label}
      title={group.hidden ? '未対応の一覧に再表示' : '未対応の一覧から非表示'}
      onClick={() => {
        void attempt(
          backend.invoke('set_group_hidden', { groupId: group.id, hidden: !group.hidden }),
        );
      }}
    />
  );
}

/** Sidebar, the sectioned photo grid and the inspector. */
export function LibraryView(): React.JSX.Element {
  const scope = useApp((state) => state.scope);
  const groups = useApp((state) => state.groups);
  const roots = useApp((state) => state.roots);
  const selection = useApp((state) => state.selection);
  const setSelection = useApp((state) => state.setSelection);
  const navigate = useApp((state) => state.navigate);
  const anchors = useApp((state) => state.listMemory.anchors);
  const cellSize = useApp((state) => state.thumbnailSize);
  const setCellSize = useApp((state) => state.setThumbnailSize);
  const actions = usePhotoActions();
  const createDraft = useCreateDraft();
  const { photos, loading } = usePhotos(scope);
  const { sections, recommended } = useSections(scope);
  const [layout, setLayout] = useState<GridLayout | null>(null);
  const [renaming, setRenaming] = useState<GroupSummary | null>(null);
  const byId = useMemo(() => new Map(photos.map((photo) => [photo.id, photo])), [photos]);
  const order = layout?.order ?? photos.map((photo) => photo.id);
  const targets = selectionTargets(selection, order);
  const title = scopeTitle(scope, groups, roots);
  const scopeGroup =
    scope.kind === 'group' ? groups.find((group) => group.id === scope.groupId) : undefined;

  // Drop selected photos that left the list. Check against the loaded photos themselves: the
  // grid's reported layout lags a render behind a list switch, and the list is empty while it
  // loads, and either would wipe a selection the user came back to.
  useEffect(() => {
    if (!loading) {
      const next = prune(
        selection,
        photos.map((photo) => photo.id),
      );
      if (next !== selection) {
        setSelection(next);
      }
    }
  }, [photos, loading, selection, setSelection]);

  const openCompare = useCallback(
    (id: PhotoId) => {
      const groupId = byId.get(id)?.groupId ?? null;
      navigate(
        groupId === null
          ? { kind: 'editor', photoId: id, back: { kind: 'library' } }
          : { kind: 'compare', groupId, photoId: id },
      );
    },
    [byId, navigate],
  );
  const openEditor = useCallback(
    (id: PhotoId) => {
      navigate({ kind: 'editor', photoId: id, back: { kind: 'library' } });
    },
    [navigate],
  );
  useLibraryHotkeys({ layout, targets, onOpen: openCompare, onEdit: openEditor });

  const isPicked = (id: PhotoId): boolean => byId.get(id)?.status === 'picked';
  const pickedTargets = targets.filter((id) => isPicked(id));
  const draftPhotos = pickedTargets.length > 0 ? pickedTargets : order.filter((id) => isPicked(id));
  const onCreateDraft = (): void => {
    const [firstId] = draftPhotos;
    const first = firstId === undefined ? undefined : byId.get(firstId);
    const groupName = groups.find((group) => group.id === first?.groupId)?.name;
    void createDraft(groupName ?? title, draftPhotos);
  };

  return (
    <div className="grid h-full min-h-0 grid-cols-[232px_minmax(0,1fr)_288px]">
      <Sidebar />
      <section aria-label={title} className="bg-surround flex min-h-0 min-w-0 flex-col">
        <div className="border-line flex h-11 shrink-0 items-center gap-3 border-b px-4">
          <div className="flex min-w-0 flex-1 items-baseline gap-2">
            <h1 className="truncate text-[14px] font-semibold tracking-[-0.01em]">{title}</h1>
            <span className="tabular text-2xs text-ink-3 shrink-0">
              {formatCount(photos.length)}枚
            </span>
          </div>
          {scopeGroup === undefined ? null : (
            <>
              <Button size="sm" tone="quiet" icon="pencil" onClick={() => setRenaming(scopeGroup)}>
                名前を変更
              </Button>
              <Button
                size="sm"
                icon="compare"
                shortcut={SHORTCUTS.library.keys.open}
                onClick={() =>
                  navigate({ kind: 'compare', groupId: scopeGroup.id, photoId: selection.focus })
                }
              >
                比較
              </Button>
            </>
          )}
          <Segmented<CellSize>
            label="サムネイルの大きさ"
            className="w-[108px]"
            value={cellSize}
            onChange={setCellSize}
            options={CELL_OPTIONS}
          />
        </div>
        <div className="min-h-0 flex-1">
          {roots.length === 0 && !loading ? (
            <EmptyLibrary />
          ) : (
            <PhotoGrid
              key={scopeKey(scope)}
              restore={{
                anchor: anchors.get(scopeKey(scope)),
                remember: (anchor) => {
                  anchors.set(scopeKey(scope), anchor);
                },
                focus: selection.focus,
              }}
              label={`${title}の写真`}
              photos={photos}
              sections={sections}
              recommended={recommended}
              selection={selection}
              onSelectionChange={setSelection}
              onOpen={openCompare}
              cellSize={CELL_SIZES[cellSize]}
              onLayout={setLayout}
              renderHeaderActions={(groupId) =>
                groupId === null ? null : (
                  <>
                    <HideGroupButton group={groups.find((group) => group.id === groupId)} />
                    <Button
                      size="sm"
                      tone="quiet"
                      icon="compare"
                      aria-label="このグループを比較"
                      title="このグループを比較"
                      onClick={() => navigate({ kind: 'compare', groupId, photoId: null })}
                    />
                  </>
                )
              }
            />
          )}
        </div>
      </section>
      <Inspector
        focus={selection.focus}
        targets={targets}
        onCompare={openCompare}
        onEdit={openEditor}
        onCreateDraft={onCreateDraft}
        canCreateDraft={draftPhotos.length > 0}
      />
      <RenameGroupDialog
        group={renaming}
        onClose={() => setRenaming(null)}
        onRename={(name) => {
          if (renaming !== null) {
            void actions.rename(renaming.id, name);
          }
          setRenaming(null);
        }}
      />
    </div>
  );
}
