import { useState } from 'react';

import { useBackend } from '../../app/backend-context';
import { SHORTCUTS, shortcutHint, useShortcuts } from '../../app/shortcuts';
import { useApp } from '../../app/store';
import { useBackendQuery } from '../../app/use-backend-query';
import type { GroupId } from '../../bindings/GroupId';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import type { PickStatus } from '../../bindings/PickStatus';
import { ACTUAL_VIEW, FIT_VIEW } from '../../lib/zoom';
import type { ZoomView as ZoomState } from '../../lib/zoom';
import { Button } from '../../ui/button';
import { Segmented } from '../../ui/segmented';
import { useCreateDraft } from '../library/use-create-draft';
import { usePhotoActions } from '../library/use-photo-actions';
import { Filmstrip, Pane } from './compare-panes';
import { ZoomView } from './zoom-view';

const NO_PHOTOS: PhotoSummary[] = [];

type Count = '1' | '2' | '3' | '4';

const HINT = shortcutHint([
  SHORTCUTS.compare.keys.move,
  SHORTCUTS.compare.keys.pick,
  SHORTCUTS.compare.keys.reject,
  SHORTCUTS.compare.keys.edit,
]);

interface PaneWindow {
  /** First pane shown before the move. */
  start: number;
  cursor: number;
  size: number;
  total: number;
}

/** Keeps the cursor inside a window of `size` panes, scrolling the window as it moves. */
function windowStart({ start, cursor, size, total }: PaneWindow): number {
  const maxStart = Math.max(0, total - size);
  if (cursor < start) {
    return cursor;
  }
  if (cursor >= start + size) {
    return Math.min(maxStart, cursor - size + 1);
  }
  return Math.min(start, maxStart);
}

/** Whether the 100% view is open, and the zoom every pane shares. */
function useCompareZoom(): {
  zoom: boolean;
  view: ZoomState;
  setView: (view: ZoomState) => void;
  toggleZoom: () => void;
} {
  const [zoom, setZoom] = useState(false);
  const [view, setView] = useState<ZoomState>(FIT_VIEW);
  const toggleZoom = (): void => {
    setView(zoom ? FIT_VIEW : ACTUAL_VIEW);
    setZoom(!zoom);
  };
  return { zoom, view, setView, toggleZoom };
}

export function CompareView({
  groupId,
  photoId,
}: {
  groupId: GroupId;
  photoId: PhotoId | null;
}): React.JSX.Element {
  const backend = useBackend();
  const navigate = useApp((state) => state.navigate);
  const group = useApp((state) => state.groups.find((candidate) => candidate.id === groupId));
  const actions = usePhotoActions();
  const createDraft = useCreateDraft();
  const query = useBackendQuery(
    `group:${groupId}`,
    () => backend.invoke('list_photos', { filter: { groupId } }),
    ['photosChanged', 'groupsChanged'],
  );
  const photos = query.data ?? NO_PHOTOS;
  const [count, setCount] = useState<Count>('2');
  const [cursorId, setCursorId] = useState<PhotoId | null>(photoId);
  const [start, setStart] = useState(0);
  const { zoom, view, setView, toggleZoom } = useCompareZoom();
  const size = Number(count);
  const found = photos.findIndex((photo) => photo.id === cursorId);
  const cursor = found === -1 ? 0 : found;
  const first = windowStart({ start, cursor, size, total: photos.length });
  const visible = photos.slice(first, first + size);
  const active = photos[cursor];
  const picked = photos.filter((photo) => photo.status === 'picked');

  const moveTo = (index: number): void => {
    const next = Math.max(0, Math.min(photos.length - 1, index));
    const target = photos[next];
    if (target !== undefined) {
      setCursorId(target.id);
      setStart(windowStart({ start: first, cursor: next, size, total: photos.length }));
    }
  };
  const back = (): void => {
    navigate({ kind: 'library' });
  };
  const edit = (): void => {
    if (active !== undefined) {
      navigate({
        kind: 'editor',
        photoId: active.id,
        back: { kind: 'compare', groupId, photoId: active.id },
      });
    }
  };

  const judge = (status: PickStatus): void => {
    if (active !== undefined) {
      void actions.setStatus([active.id], status);
    }
  };
  useShortcuts('compare', {
    move: ({ chord }) => moveTo(chord === 'ArrowLeft' ? cursor - 1 : cursor + 1),
    zoom: toggleZoom,
    pick: () => judge('picked'),
    reject: () => judge('rejected'),
    unreview: () => judge('unreviewed'),
    rate: ({ chord }) => {
      if (active !== undefined) {
        void actions.setRating(active.id, Number(chord));
      }
    },
    hideGroup: () => {
      if (group !== undefined) {
        void actions.setGroupHidden(group.id, !group.hidden);
      }
    },
    edit,
    back: () => {
      if (zoom) {
        toggleZoom();
      } else {
        back();
      }
    },
  });

  return (
    <div className="bg-surround flex h-full min-h-0 flex-col">
      <div className="border-line flex h-11 shrink-0 items-center gap-3 border-b px-3">
        <Button
          tone="quiet"
          icon="chevronLeft"
          onClick={back}
          shortcut={SHORTCUTS.compare.keys.back}
        >
          ライブラリ
        </Button>
        <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
          <h1 className="truncate text-[14px] font-semibold tracking-[-0.01em]">
            {group?.name ?? '比較'}
          </h1>
          <span className="tabular text-2xs text-ink-3 shrink-0">
            {photos.length === 0 ? '' : `${cursor + 1} / ${photos.length}`}
          </span>
          {picked.length > 0 ? (
            <span className="tabular text-2xs text-accent shrink-0">採用 {picked.length}</span>
          ) : null}
        </div>
        <span className="text-2xs text-ink-3 hidden xl:inline">{HINT}</span>
        <Segmented<Count>
          label="表示枚数"
          className="w-[148px]"
          value={count}
          onChange={setCount}
          options={[
            { value: '1', label: '1', title: '1枚表示' },
            { value: '2', label: '2', title: '2枚表示' },
            { value: '3', label: '3', title: '3枚表示' },
            { value: '4', label: '4', title: '4枚表示' },
          ]}
        />
        <Button
          icon="zoom"
          aria-pressed={zoom}
          shortcut={SHORTCUTS.compare.keys.zoom}
          onClick={toggleZoom}
        >
          100%
        </Button>
        <Button
          tone="primary"
          icon="send"
          disabled={picked.length === 0}
          onClick={() => {
            void createDraft(
              group?.name ?? '新しい下書き',
              picked.map((photo) => photo.id),
            );
          }}
        >
          下書きを作成
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 gap-2 p-3">
        {zoom && active !== undefined ? (
          <ZoomView photo={active} view={view} onViewChange={setView} />
        ) : (
          visible.map((photo) => (
            <Pane
              key={photo.id}
              photo={photo}
              active={photo.id === active?.id}
              recommended={photo.id === group?.recommendedPhotoId}
              onActivate={() => setCursorId(photo.id)}
              view={view}
              onViewChange={setView}
            />
          ))
        )}
      </div>
      <Filmstrip photos={photos} cursor={cursor} onPick={moveTo} />
    </div>
  );
}
