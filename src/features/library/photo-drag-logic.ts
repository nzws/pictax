import type { GroupId } from '../../bindings/GroupId';
import type { PhotoId } from '../../bindings/PhotoId';
import { groupId } from '../../lib/ids';
import type { Selection } from '../../lib/selection';

/** How far the pointer moves before a press becomes a drag, in px. */
export const DRAG_DISTANCE = 6;

const GROUP_PREFIX = 'group:';

export function groupDropId(id: GroupId): string {
  return `${GROUP_PREFIX}${id}`;
}

export function parseGroupDropId(id: unknown): GroupId | null {
  if (typeof id !== 'string' || !id.startsWith(GROUP_PREFIX)) {
    return null;
  }
  const value = Number(id.slice(GROUP_PREFIX.length));
  return Number.isSafeInteger(value) && value > 0 ? groupId(value) : null;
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
