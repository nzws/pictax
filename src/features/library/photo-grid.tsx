import { useVirtualizer } from '@tanstack/react-virtual';
import { clsx } from 'clsx';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { MouseEvent, ReactNode } from 'react';

import { HOTKEY_TARGET } from '../../app/key-events';
import { useElementSize } from '../../app/use-element-size';
import type { GroupId } from '../../bindings/GroupId';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import { buildGridLayout } from '../../lib/grid-layout';
import type { GridLayout, GridRow, SectionInfo } from '../../lib/grid-layout';
import type { Selection } from '../../lib/selection';
import { select } from '../../lib/selection';
import { Icon } from '../../ui/icon';
import { PhotoImage } from '../../ui/photo-image';

const GAP = 6;
const HEADER_HEIGHT = 46;
const PADDING = 16;

const STATUS_TEXT = { picked: '、採用', rejected: '、除外', unreviewed: '' } as const;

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
  /** Where this list's scroll offset is remembered, so returning to it lands in the same place. */
  scrollMemory: { offsets: Map<string, number>; key: string };
}

function Stars({ rating }: { rating: number }): React.JSX.Element | null {
  return rating === 0 ? null : (
    <span className="tabular text-2xs text-accent rounded-sm bg-black/55 px-1 leading-4">
      {'★'.repeat(rating)}
    </span>
  );
}

interface CellProps {
  photo: PhotoSummary;
  size: number;
  selected: boolean;
  focused: boolean;
  recommended: boolean;
  onPointer: (id: PhotoId, event: MouseEvent) => void;
  onOpen: (id: PhotoId) => void;
}

function CellView({
  photo,
  size,
  selected,
  focused,
  recommended,
  onPointer,
  onOpen,
}: CellProps): React.JSX.Element {
  const rejected = photo.status === 'rejected';
  return (
    <button
      type="button"
      data-photo-id={photo.id}
      {...HOTKEY_TARGET}
      aria-pressed={selected}
      aria-label={`${photo.fileName}${STATUS_TEXT[photo.status]}${photo.rating > 0 ? `、星${photo.rating}` : ''}`}
      tabIndex={focused ? 0 : -1}
      onMouseDown={(event) => {
        onPointer(photo.id, event);
      }}
      onDoubleClick={() => {
        onOpen(photo.id);
      }}
      style={{ width: size, height: size, padding: Math.round(size * 0.07) }}
      // No transitions: culling keys fire hundreds of times a session and must feel instant.
      className={clsx(
        'relative block shrink-0 rounded-[4px] outline-none',
        selected ? 'bg-white/14' : 'bg-white/[0.035] hover:bg-white/[0.07]',
        focused && 'ring-2 ring-accent ring-inset',
      )}
    >
      <PhotoImage path={photo.thumbPath} alt="" className={clsx(rejected && 'opacity-30')} />
      {photo.status === 'picked' ? (
        <span
          aria-hidden="true"
          className="border-t-accent absolute top-0 left-0 size-0 border-t-[18px] border-r-[18px] border-r-transparent"
        />
      ) : null}
      {rejected ? (
        <Icon name="reject" size={14} className="text-reject absolute top-1.5 left-1.5" />
      ) : null}
      <span className="absolute right-1.5 bottom-1.5 left-1.5 flex items-end justify-between gap-1">
        <Stars rating={photo.rating} />
        <span className="ml-auto flex gap-1">
          {photo.edited ? (
            <span
              title="編集済み"
              className="text-ink-2 grid size-4 place-items-center rounded-sm bg-black/55"
            >
              <Icon name="sliders" size={11} />
            </span>
          ) : null}
          {recommended ? (
            <span className="text-accent rounded-sm bg-black/60 px-1 text-[10px] leading-4">
              おすすめ
            </span>
          ) : null}
        </span>
      </span>
    </button>
  );
}

/** Cells re-render only when their own photo or state changes. */
const Cell = memo(CellView);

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
  scrollMemory,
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

  const virtualizer = useVirtualizer({
    count: layout.rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (layout.rows[index]?.kind === 'header' ? HEADER_HEIGHT : size + GAP),
    overscan: 3,
    paddingStart: PADDING - (layout.rows[0]?.kind === 'header' ? 8 : 0),
    paddingEnd: 72,
    getItemKey: (index) => layout.rows[index]?.key ?? index,
    initialOffset: () => scrollMemory.offsets.get(scrollMemory.key) ?? 0,
    onChange: (instance) => {
      scrollMemory.offsets.set(scrollMemory.key, instance.scrollOffset ?? 0);
    },
  });

  // Coming back from compare or the editor: hand keyboard focus back to the photo that was
  // focused, so culling continues without a click. The cell appears only after the photos load
  // and the virtualizer renders the restored scroll range, so retry after every render until it
  // exists; once focused this does nothing.
  const pendingFocus = useRef(selection.focus);
  useEffect(() => {
    const id = pendingFocus.current;
    if (id === null) {
      return;
    }
    const cell = scrollRef.current?.querySelector<HTMLElement>(`[data-photo-id="${id}"]`);
    if (cell !== null && cell !== undefined) {
      pendingFocus.current = null;
      cell.focus({ preventScroll: true });
    }
  });

  useEffect(() => {
    virtualizer.measure();
  }, [virtualizer, size, layout]);

  const { focus } = selection;
  const focusRow = focus === null ? undefined : layout.place.get(focus)?.row;
  useEffect(() => {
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
  const stablePointer = useCallback((id: PhotoId, event: MouseEvent) => {
    const { current } = latest;
    if (event.button === 0) {
      current.onSelectionChange(
        select(current.selection, current.order, {
          id,
          range: event.shiftKey,
          toggle: event.metaKey || event.ctrlKey,
        }),
      );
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
                <Header row={row} actions={renderHeaderActions?.(row.groupId)} />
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
