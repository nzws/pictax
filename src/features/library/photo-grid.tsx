import { useVirtualizer } from '@tanstack/react-virtual';
import { clsx } from 'clsx';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { MouseEvent, ReactNode } from 'react';

import type { ScrollAnchor } from '../../app/store';
import { useElementSize } from '../../app/use-element-size';
import type { GroupId } from '../../bindings/GroupId';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import { buildGridLayout } from '../../lib/grid-layout';
import type { GridLayout, GridRow, SectionInfo } from '../../lib/grid-layout';
import type { Selection } from '../../lib/selection';
import { press, single } from '../../lib/selection';
import { Cell } from './photo-cell';
import { useGroupDrop } from './photo-drag';
import { DRAG_DISTANCE } from './photo-drag-logic';
import { anchorAt, useListRestore } from './use-list-restore';

const GAP = 6;
const HEADER_HEIGHT = 46;
const PADDING = 16;

interface PhotoGridProps {
  label: string;
  photos: readonly PhotoSummary[];
  sections: ReadonlyMap<GroupId, SectionInfo> | null;
  recommended: ReadonlySet<PhotoId>;
  selection: Selection;
  onSelectionChange: (selection: Selection) => void;
  onOpen: (id: PhotoId) => void;
  /** Minimum cell edge in px; the grid fits as many columns as it can. */
  cellSize: number;
  renderHeaderActions?: (groupId: GroupId | null) => ReactNode;
  /** Reports the layout so arrow keys can move by rows. */
  onLayout: (layout: GridLayout) => void;
  /** Where the user left this list, and where to record where it is now. */
  restore: {
    anchor: ScrollAnchor | undefined;
    remember: (anchor: ScrollAnchor) => void;
    focus: PhotoId | null;
  };
}

function Header({
  row,
  actions,
}: {
  row: Extract<GridRow, { kind: 'header' }>;
  actions: ReactNode;
}): React.JSX.Element {
  return (
    <div className="flex h-full items-end justify-between gap-3 pb-2">
      <div className="flex min-w-0 items-baseline gap-2.5">
        <h3 className="truncate text-[13px] font-semibold tracking-[-0.005em]" title={row.title}>
          {row.title}
        </h3>
        <span className="tabular text-2xs text-ink-3 shrink-0">{row.count}枚</span>
        {row.picked > 0 ? (
          <span className="tabular text-2xs text-accent shrink-0">採用 {row.picked}</span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">{actions}</div>
    </div>
  );
}

/** A group's header, which photos can be dropped on to move them into the group. */
function DropHeader({
  row,
  groupId,
  actions,
}: {
  row: Extract<GridRow, { kind: 'header' }>;
  groupId: GroupId;
  actions: ReactNode;
}): React.JSX.Element {
  const { setNodeRef, isOver } = useGroupDrop(groupId, 'header');
  return (
    <div
      ref={setNodeRef}
      className={clsx(
        '-mx-2 h-full rounded-md px-2',
        isOver && 'bg-accent-soft ring-accent ring-1',
      )}
    >
      <Header row={row} actions={actions} />
    </div>
  );
}

function GroupHeader({
  row,
  actions,
}: {
  row: Extract<GridRow, { kind: 'header' }>;
  actions: ReactNode;
}): React.JSX.Element {
  if (row.groupId === null) {
    return <Header row={row} actions={actions} />;
  }
  return <DropHeader row={row} groupId={row.groupId} actions={actions} />;
}

/**
 * Virtualized, sectioned thumbnail grid. Each photo is a toggle button; the focused one holds
 * the tab stop (roving tabindex) and the library's arrow keys move it.
 */
export function PhotoGrid({
  label,
  photos,
  sections,
  recommended,
  selection,
  onSelectionChange,
  onOpen,
  cellSize,
  renderHeaderActions,
  onLayout,
  restore,
}: PhotoGridProps): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { width } = useElementSize(scrollRef);
  const inner = Math.max(0, width - PADDING * 2);
  const columns = Math.max(1, Math.floor((inner + GAP) / (cellSize + GAP)));
  const size = Math.max(40, Math.floor((inner - GAP * (columns - 1)) / columns));
  const layout = useMemo(
    () => buildGridLayout(photos, columns, sections),
    [photos, columns, sections],
  );
  const byId = useMemo(() => new Map(photos.map((photo) => [photo.id, photo])), [photos]);

  useEffect(() => {
    onLayout(layout);
  }, [layout, onLayout]);

  const layoutRef = useRef(layout);
  useLayoutEffect(() => {
    layoutRef.current = layout;
  });

  const virtualizer = useVirtualizer({
    count: layout.rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (layout.rows[index]?.kind === 'header' ? HEADER_HEIGHT : size + GAP),
    overscan: 3,
    paddingStart: PADDING - (layout.rows[0]?.kind === 'header' ? 8 : 0),
    paddingEnd: 72,
    getItemKey: (index) => layout.rows[index]?.key ?? index,
    onChange: (instance) => {
      const anchor = anchorAt(layoutRef.current, instance);
      if (anchor !== null) {
        restore.remember(anchor);
      }
    },
  });
  useListRestore(restore, { layout, virtualizer, scrollRef, focus: selection.focus });

  useEffect(() => {
    virtualizer.measure();
  }, [virtualizer, size, layout]);

  // Keep the focused photo in view as it moves, but not for the focus a list is restored with:
  // that would override the remembered scroll position with wherever the selection sits.
  const { focus } = selection;
  const focusRow = focus === null ? undefined : layout.place.get(focus)?.row;
  const restoredFocus = useRef<PhotoId | null | undefined>(restore.focus);
  useEffect(() => {
    if (focus === restoredFocus.current) {
      return;
    }
    restoredFocus.current = undefined;
    if (focusRow === undefined || focus === null) {
      return;
    }
    virtualizer.scrollToIndex(focusRow, { align: 'auto' });
    const root = scrollRef.current;
    if (root?.contains(document.activeElement) === true) {
      root.querySelector<HTMLElement>(`[data-photo-id="${focus}"]`)?.focus({ preventScroll: true });
    }
  }, [virtualizer, focusRow, focus]);

  // Cells get one stable callback that reads the latest selection, so a click does not
  // re-render every memoized cell.
  const latest = useRef({ selection, order: layout.order, onSelectionChange });
  useLayoutEffect(() => {
    latest.current = { selection, order: layout.order, onSelectionChange };
  });
  const pendingCollapse = useRef<{ id: PhotoId; x: number; y: number } | null>(null);
  const stablePointer = useCallback((id: PhotoId, event: MouseEvent) => {
    const { current } = latest;
    if (event.button === 0) {
      const { next, collapseOnClick } = press(current.selection, current.order, {
        id,
        range: event.shiftKey,
        toggle:
          event.metaKey ||
          event.ctrlKey ||
          (event.target instanceof Element &&
            event.target.closest('[data-select-toggle]') !== null),
      });
      pendingCollapse.current = collapseOnClick ? { id, x: event.clientX, y: event.clientY } : null;
      current.onSelectionChange(next);
    }
  }, []);
  const stableClick = useCallback((id: PhotoId, event: MouseEvent) => {
    const pending = pendingCollapse.current;
    pendingCollapse.current = null;
    const moved =
      pending === null ? 0 : Math.hypot(event.clientX - pending.x, event.clientY - pending.y);
    if (pending?.id === id && moved < DRAG_DISTANCE) {
      latest.current.onSelectionChange(single(id));
    }
  }, []);

  return (
    <div ref={scrollRef} aria-label={label} className="bg-surround relative h-full overflow-y-auto">
      <div style={{ height: virtualizer.getTotalSize() }} className="relative w-full">
        {virtualizer.getVirtualItems().map((item) => {
          const row = layout.rows[item.index];
          if (row === undefined) {
            return null;
          }
          return (
            <div
              key={item.key}
              className="absolute right-0 left-0"
              style={{
                transform: `translateY(${item.start}px)`,
                height: item.size,
                paddingLeft: PADDING,
                paddingRight: PADDING,
              }}
            >
              {row.kind === 'header' ? (
                <GroupHeader row={row} actions={renderHeaderActions?.(row.groupId)} />
              ) : (
                <div className="flex" style={{ gap: GAP }}>
                  {row.ids.map((id) => {
                    const photo = byId.get(id);
                    return photo === undefined ? null : (
                      <Cell
                        key={id}
                        photo={photo}
                        size={size}
                        selected={selection.ids.has(id)}
                        focused={focus === id}
                        recommended={recommended.has(id)}
                        onPointer={stablePointer}
                        onClickRelease={stableClick}
                        onOpen={onOpen}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
