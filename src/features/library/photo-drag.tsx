import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { CollisionDetection, DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import { useState } from 'react';
import type { ReactNode } from 'react';

import type { GroupId } from '../../bindings/GroupId';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import type { Selection } from '../../lib/selection';
import { PhotoImage } from '../../ui/photo-image';
import {
  DRAG_DISTANCE,
  dropGroup,
  groupDropId,
  onlyVisible,
  photosToDrag,
  photosToMove,
} from './photo-drag-logic';
import type { DropSurface } from './photo-drag-logic';
import { usePhotoActions } from './use-photo-actions';

interface PhotoDragProps {
  selection: Selection;
  order: readonly PhotoId[];
  photos: ReadonlyMap<PhotoId, PhotoSummary>;
  children: ReactNode;
}

/**
 * The target under the pointer, among those the browser shows there. `pointerWithin` alone
 * matches a virtualized row that is mounted but scrolled out of view behind the toolbar.
 */
const visibleUnderPointer: CollisionDetection = (args) => {
  const { pointerCoordinates } = args;
  if (pointerCoordinates === null) {
    return [];
  }
  const hits = document.elementsFromPoint(pointerCoordinates.x, pointerCoordinates.y);
  const found = pointerWithin(args);
  const visible = new Set(
    onlyVisible(
      found.map((collision) => collision.id),
      (id) =>
        args.droppableContainers.find((container) => container.id === id)?.node.current ?? null,
      hits,
    ),
  );
  return found.filter((collision) => visible.has(collision.id));
};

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
    const target = dropGroup(over?.data.current);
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
      collisionDetection={visibleUnderPointer}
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
export function useGroupDrop(
  id: GroupId,
  surface: DropSurface,
): {
  setNodeRef: (element: HTMLElement | null) => void;
  isOver: boolean;
} {
  const { setNodeRef, isOver } = useDroppable({
    id: groupDropId(id, surface),
    data: { groupId: id },
  });
  return { setNodeRef, isOver };
}
