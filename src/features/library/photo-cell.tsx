import { useDraggable } from '@dnd-kit/core';
import { clsx } from 'clsx';
import { memo } from 'react';
import type { MouseEvent } from 'react';

import { HOTKEY_TARGET } from '../../app/key-events';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import { Icon } from '../../ui/icon';
import { PhotoImage } from '../../ui/photo-image';

const STATUS_TEXT = { picked: '、採用', rejected: '、除外', unreviewed: '' } as const;

function Stars({ rating }: { rating: number }): React.JSX.Element | null {
  return rating === 0 ? null : (
    <span className="tabular text-2xs text-accent rounded-sm bg-black/55 px-1 leading-4">
      {'★'.repeat(rating)}
    </span>
  );
}

export interface CellProps {
  photo: PhotoSummary;
  size: number;
  selected: boolean;
  focused: boolean;
  recommended: boolean;
  onPointer: (id: PhotoId, event: MouseEvent) => void;
  onClickRelease: (id: PhotoId, event: MouseEvent) => void;
  onOpen: (id: PhotoId) => void;
}

function CellView({
  photo,
  size,
  selected,
  focused,
  recommended,
  onPointer,
  onClickRelease,
  onOpen,
}: CellProps): React.JSX.Element {
  const rejected = photo.status === 'rejected';
  // Only the pointer listeners: dnd-kit's attributes would override the roving tabindex and
  // the toggle-button semantics.
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: photo.id });
  return (
    <button
      ref={setNodeRef}
      {...listeners}
      type="button"
      data-photo-id={photo.id}
      {...HOTKEY_TARGET}
      aria-pressed={selected}
      aria-label={`${photo.fileName}${STATUS_TEXT[photo.status]}${photo.rating > 0 ? `、星${photo.rating}` : ''}`}
      tabIndex={focused ? 0 : -1}
      onMouseDown={(event) => {
        onPointer(photo.id, event);
      }}
      onClick={(event) => {
        onClickRelease(photo.id, event);
      }}
      onDoubleClick={() => {
        onOpen(photo.id);
      }}
      style={{ width: size, height: size, padding: Math.round(size * 0.07) }}
      // No transitions: culling keys fire hundreds of times a session and must feel instant.
      className={clsx(
        'group relative block shrink-0 rounded-[4px] outline-none',
        selected ? 'bg-white/14' : 'bg-white/[0.035] hover:bg-white/[0.07]',
        focused && 'ring-2 ring-accent ring-inset',
        isDragging && 'opacity-40',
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
      {/* Clicking the corner adds or removes the photo, like Command-click. */}
      <span
        aria-hidden="true"
        data-select-toggle
        className={clsx(
          'absolute top-1.5 right-1.5 grid size-[18px] place-items-center rounded-full',
          selected
            ? 'bg-accent text-accent-ink'
            : 'border-[1.5px] border-white/70 bg-black/35 opacity-0 group-hover:opacity-100',
        )}
      >
        {selected ? <Icon name="check" size={12} /> : null}
      </span>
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
export const Cell = memo(CellView);
