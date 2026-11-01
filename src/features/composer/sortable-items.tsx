import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { Announcements, DragEndEvent } from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { clsx } from 'clsx';

import type { PhotoId } from '../../bindings/PhotoId';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import { Icon } from '../../ui/icon';
import { PhotoImage } from '../../ui/photo-image';

interface SortableItemsProps {
  ids: readonly PhotoId[];
  photos: ReadonlyMap<PhotoId, PhotoSummary>;
  onReorder: (ids: PhotoId[]) => void;
  onEdit: (id: PhotoId) => void;
  onRemove: (id: PhotoId) => void;
}

function position(ids: readonly PhotoId[], id: string | number): number {
  return ids.findIndex((candidate) => String(candidate) === String(id)) + 1;
}

function Row({
  id,
  index,
  photo,
  onEdit,
  onRemove,
}: {
  id: PhotoId;
  index: number;
  photo: PhotoSummary | undefined;
  onEdit: () => void;
  onRemove: () => void;
}): React.JSX.Element {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    attributes: { roleDescription: '並べ替えできる写真' },
  });
  const cover = index === 0;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={clsx(
        'group/item flex items-center gap-2.5 rounded-md p-1.5 pr-2',
        isDragging
          ? 'relative z-10 bg-raised shadow-[0_8px_24px_rgb(0_0_0/0.45)]'
          : 'hover:bg-white/[0.04]',
        cover && !isDragging && 'bg-accent-soft',
      )}
    >
      <button
        type="button"
        aria-label={`${index + 1}枚目 ${photo?.fileName ?? ''} を並べ替え`}
        className="text-ink-3 hover:text-ink grid h-12 w-5 shrink-0 cursor-grab touch-none place-items-center rounded active:cursor-grabbing"
        {...attributes}
        {...listeners}
      >
        <Icon name="grip" size={16} />
      </button>
      <div
        className={clsx(
          'size-12 shrink-0 overflow-hidden rounded-[3px] bg-white/5',
          cover && 'ring-2 ring-accent',
        )}
      >
        <PhotoImage path={photo?.thumbPath ?? null} alt="" fit="cover" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="tabular text-ink-3 text-[12px]">{index + 1}</span>
          {cover ? (
            <span className="bg-accent text-accent-ink rounded-sm px-1 text-[10px] leading-4 font-semibold">
              カバー
            </span>
          ) : null}
        </div>
        <div className="text-ink-2 truncate text-[12px]">{photo?.fileName ?? '不明な写真'}</div>
      </div>
      <button
        type="button"
        aria-label={`${index + 1}枚目を編集`}
        title="編集"
        onClick={onEdit}
        className="text-ink-3 hover:text-ink grid size-6 shrink-0 place-items-center rounded opacity-0 transition-opacity duration-100 group-hover/item:opacity-100 hover:bg-white/8 focus-visible:opacity-100"
      >
        <Icon name="sliders" size={13} />
      </button>
      <button
        type="button"
        aria-label={`${index + 1}枚目を下書きから外す`}
        onClick={onRemove}
        className="text-ink-3 hover:text-ink grid size-6 shrink-0 place-items-center rounded opacity-0 transition-opacity duration-100 group-hover/item:opacity-100 hover:bg-white/8 focus-visible:opacity-100"
      >
        <Icon name="close" size={13} />
      </button>
    </li>
  );
}

/** Carousel order. Drag the grip, or focus it and use Space and the arrow keys. */
export function SortableItems({
  ids,
  photos,
  onReorder,
  onEdit,
  onRemove,
}: SortableItemsProps): React.JSX.Element {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const announcements: Announcements = {
    onDragStart: ({ active }) => `${position(ids, active.id)}枚目を持ち上げました。`,
    onDragOver: ({ over }) => (over === null ? '' : `${position(ids, over.id)}番目の位置です。`),
    onDragEnd: ({ over }) =>
      over === null ? '並べ替えを取り消しました。' : `${position(ids, over.id)}番目に置きました。`,
    onDragCancel: () => '並べ替えを取り消しました。',
  };
  const onDragEnd = ({ active, over }: DragEndEvent): void => {
    if (over === null || active.id === over.id) {
      return;
    }
    const from = position(ids, active.id) - 1;
    const to = position(ids, over.id) - 1;
    onReorder(arrayMove([...ids], from, to));
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable: 'Space で選択、上下の矢印キーで移動、Space で確定、Escape で取り消し。',
        },
      }}
    >
      <SortableContext items={[...ids]} strategy={verticalListSortingStrategy}>
        <ol aria-label="カルーセルの順番" className="flex flex-col gap-0.5">
          {ids.map((id, index) => (
            <Row
              key={id}
              id={id}
              index={index}
              photo={photos.get(id)}
              onEdit={() => onEdit(id)}
              onRemove={() => onRemove(id)}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}
