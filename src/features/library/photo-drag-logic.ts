import type { GroupId } from '../../bindings/GroupId';
import type { PhotoId } from '../../bindings/PhotoId';
import { groupId } from '../../lib/ids';
import type { Selection } from '../../lib/selection';

/** How far the pointer moves before a press becomes a drag, in px. */
export const DRAG_DISTANCE = 6;

/** Where a group accepts drops; each surface needs its own droppable id. */
export type DropSurface = 'sidebar' | 'header';

export function groupDropId(id: GroupId, surface: DropSurface): string {
  return `group:${surface}:${id}`;
}

/** The group a drop target stands for, read from its droppable data. */
export function dropGroup(data: unknown): GroupId | null {
  if (typeof data !== 'object' || data === null || !('groupId' in data)) {
    return null;
  }
  const value = data.groupId;
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? groupId(value)
    : null;
}

/** The photos a drag carries: the whole selection when it holds the dragged photo. */
export function photosToDrag(
  selection: Selection,
  order: readonly PhotoId[],
  dragged: PhotoId,
): PhotoId[] {
  return selection.ids.has(dragged) ? order.filter((id) => selection.ids.has(id)) : [dragged];
}

/** The dragged photos that are not already in the target group. */
export function photosToMove(
  dragged: readonly PhotoId[],
  target: GroupId,
  groupOf: (id: PhotoId) => GroupId | null,
): PhotoId[] {
  return dragged.filter((id) => groupOf(id) !== target);
}

/**
 * Keeps the targets that are actually on screen at the pointer: `hits` is what the browser
 * hit-tests there, so a target scrolled out of view behind a toolbar is not among them.
 */
export function onlyVisible<Id>(
  ids: readonly Id[],
  nodeOf: (id: Id) => HTMLElement | null,
  hits: readonly Element[],
): Id[] {
  return ids.filter((id) => {
    const node = nodeOf(id);
    return node !== null && hits.some((hit) => node.contains(hit));
  });
}
