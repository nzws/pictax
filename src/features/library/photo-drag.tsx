import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import { useState } from 'react';
import type { ReactNode } from 'react';

import type { GroupId } from '../../bindings/GroupId';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import type { Selection } from '../../lib/selection';
import { PhotoImage } from '../../ui/photo-image';
import {
  DRAG_DISTANCE,
  groupDropId,
  parseGroupDropId,
  photosToDrag,
  photosToMove,
} from './photo-drag-logic';
import { usePhotoActions } from './use-photo-actions';

interface PhotoDragProps {
  selection: Selection;
  order: readonly PhotoId[];
  photos: ReadonlyMap<PhotoId, PhotoSummary>;
  children: ReactNode;
}

/** Lets photo cells be dragged onto a group, in the sidebar or the grid, to move them there. */
export function PhotoDragProvider({
  selection,
  order,
  photos,
  children,
}: PhotoDragProps): React.JSX.Element {
  const actions = usePhotoActions();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: DRAG_DISTANCE } }),
  );
  const [drag, setDrag] = useState<{ lead: PhotoId; ids: PhotoId[] } | null>(null);
  const lead = drag === null ? undefined : photos.get(drag.lead);
  const count = drag?.ids.length ?? 0;

  const onDragStart = ({ active }: DragStartEvent): void => {
    const id = order.find((candidate) => candidate === active.id);
    setDrag(id === undefined ? null : { lead: id, ids: photosToDrag(selection, order, id) });
  };
  const onDragEnd = ({ over }: DragEndEvent): void => {
    const target = parseGroupDropId(over?.id ?? null);
    const ids =
      target === null
        ? []
        : photosToMove(drag?.ids ?? [], target, (id) => photos.get(id)?.groupId ?? null);
    setDrag(null);
    if (target !== null && ids.length > 0) {
      void actions.move(ids, target);
    }
  };

  return (
    <DndContext
      sensors={sensors}
      // The target is what the pointer is over; a large thumbnail overlaps several sidebar rows.
      collisionDetection={pointerWithin}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDrag(null)}
    >
      {children}
      <DragOverlay dropAnimation={null}>
        {lead === undefined ? null : (
          <div className="bg-raised relative size-20 rounded-md p-1 shadow-[0_12px_32px_rgb(0_0_0/0.5)]">
            <PhotoImage path={lead.thumbPath} alt="" />
            {count > 1 ? (
              <span className="tabular bg-accent text-accent-ink absolute -top-2 -right-2 rounded-full px-1.5 text-[11px] leading-5 font-semibold">
                {count}
              </span>
            ) : null}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

/** Makes an element a drop target for the given group. */
export function useGroupDrop(id: GroupId): {
  setNodeRef: (element: HTMLElement | null) => void;
  isOver: boolean;
} {
  const { setNodeRef, isOver } = useDroppable({ id: groupDropId(id) });
  return { setNodeRef, isOver };
}
