import { useCallback, useEffect, useMemo, useState } from 'react';

import { useBackend } from '../../app/backend-context';
import { scopeFilter, scopeKey, useApp } from '../../app/store';
import type { Scope } from '../../app/store';
import { useBackendQuery } from '../../app/use-backend-query';
import type { GroupId } from '../../bindings/GroupId';
import type { GroupSummary } from '../../bindings/GroupSummary';
import type { LibraryRoot } from '../../bindings/LibraryRoot';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import { folderName, formatDay } from '../../lib/format';
import type { GridLayout, SectionInfo } from '../../lib/grid-layout';
import { prune, targets as selectionTargets } from '../../lib/selection';
import { unreachable } from '../../lib/unreachable';
import { Button } from '../../ui/button';
import { EmptyLibrary } from './empty-library';
import { Inspector } from './inspector';
import { CELL_SIZES, HideGroupButton, LibraryHeader } from './library-header';
import { PhotoDragProvider } from './photo-drag';
import { PhotoGrid } from './photo-grid';
import { RenameGroupDialog } from './rename-group-dialog';
import { Sidebar } from './sidebar';
import { useCreateDraft } from './use-create-draft';
import { useLibraryHotkeys } from './use-library-hotkeys';
import { usePhotoActions } from './use-photo-actions';

/** Stable while loading, so memoized layouts do not rebuild every render. */
const NO_PHOTOS: PhotoSummary[] = [];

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
  const actions = usePhotoActions();
  const createDraft = useCreateDraft();
  const { photos, loading } = usePhotos(scope);
  const { sections, recommended } = useSections(scope);
  const [layout, setLayout] = useState<GridLayout | null>(null);
  const [renaming, setRenaming] = useState<GroupSummary | null>(null);
  const byId = useMemo(() => new Map(photos.map((photo) => [photo.id, photo])), [photos]);
  const shownGroups = useMemo(() => new Set(photos.map((photo) => photo.groupId)), [photos]);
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
  const toggleFocusedGroup = (): void => {
    const groupId = selection.focus === null ? null : byId.get(selection.focus)?.groupId;
    const group = groups.find((candidate) => candidate.id === groupId);
    if (group !== undefined) {
      void actions.setGroupHidden(group.id, !group.hidden);
    }
  };
  useLibraryHotkeys({
    layout,
    targets,
    onOpen: openCompare,
    onEdit: openEditor,
    onToggleHidden: toggleFocusedGroup,
  });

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
    <PhotoDragProvider selection={selection} order={order} photos={byId}>
      <div className="grid h-full min-h-0 grid-cols-[232px_minmax(0,1fr)_288px]">
        <Sidebar />
        <section aria-label={title} className="bg-surround flex min-h-0 min-w-0 flex-col">
          <LibraryHeader
            title={title}
            count={photos.length}
            scope={scope}
            shownGroups={shownGroups}
            scopeGroup={scopeGroup}
            onRename={setRenaming}
            onCompare={(groupId) =>
              navigate({ kind: 'compare', groupId, photoId: selection.focus })
            }
          />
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
    </PhotoDragProvider>
  );
}
