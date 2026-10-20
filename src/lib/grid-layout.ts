import type { GroupId } from '../bindings/GroupId';
import type { PhotoId } from '../bindings/PhotoId';
import type { PhotoSummary } from '../bindings/PhotoSummary';

export interface SectionInfo {
  name: string;
  pickedCount: number;
}

export type GridRow =
  | {
      kind: 'header';
      key: string;
      groupId: GroupId | null;
      title: string;
      count: number;
      picked: number;
    }
  | { kind: 'photos'; key: string; ids: PhotoId[] };

export interface Place {
  row: number;
  col: number;
}

export interface GridLayout {
  rows: GridRow[];
  /** Photo ids in reading order. */
  order: PhotoId[];
  place: ReadonlyMap<PhotoId, Place>;
}

export type Direction = 'left' | 'right' | 'up' | 'down';

const UNGROUPED = '未分類';

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function bucketByGroup(photos: readonly PhotoSummary[]): Map<GroupId | null, PhotoId[]> {
  const buckets = new Map<GroupId | null, PhotoId[]>();
  for (const photo of photos) {
    const bucket = buckets.get(photo.groupId);
    if (bucket === undefined) {
      buckets.set(photo.groupId, [photo.id]);
    } else {
      bucket.push(photo.id);
    }
  }
  return buckets;
}

/**
 * Lays photos out in rows of `columns`. With `sections`, each group gets a header row and
 * starts on a new row, in the order its first photo appears.
 */
export function buildGridLayout(
  photos: readonly PhotoSummary[],
  columns: number,
  sections: ReadonlyMap<GroupId, SectionInfo> | null,
): GridLayout {
  const rows: GridRow[] = [];
  const order: PhotoId[] = [];
  const place = new Map<PhotoId, Place>();
  const pushPhotos = (ids: readonly PhotoId[], key: string): void => {
    for (const [index, line] of chunk(ids, Math.max(1, columns)).entries()) {
      for (const [col, id] of line.entries()) {
        place.set(id, { row: rows.length, col });
        order.push(id);
      }
      rows.push({ kind: 'photos', key: `${key}:${index}`, ids: line });
    }
  };
  if (sections === null) {
    pushPhotos(
      photos.map((photo) => photo.id),
      'all',
    );
    return { rows, order, place };
  }
  for (const [groupId, ids] of bucketByGroup(photos)) {
    const info = groupId === null ? undefined : sections.get(groupId);
    rows.push({
      kind: 'header',
      key: `header:${groupId ?? 'none'}`,
      groupId,
      // A group the list has not caught up with yet gets a blank title, not a wrong one.
      title: info?.name ?? (groupId === null ? UNGROUPED : ''),
      count: ids.length,
      picked: info?.pickedCount ?? 0,
    });
    pushPhotos(ids, String(groupId ?? 'none'));
  }
  return { rows, order, place };
}

function photoRow(layout: GridLayout, row: number, step: 1 | -1): PhotoId[] | null {
  for (let index = row + step; index >= 0 && index < layout.rows.length; index += step) {
    const candidate = layout.rows[index];
    if (candidate?.kind === 'photos') {
      return candidate.ids;
    }
  }
  return null;
}

/** The photo an arrow key lands on, or the same photo at an edge. */
export function neighbour(layout: GridLayout, id: PhotoId, direction: Direction): PhotoId {
  const index = layout.order.indexOf(id);
  const at = layout.place.get(id);
  if (index === -1 || at === undefined) {
    return layout.order[0] ?? id;
  }
  if (direction === 'left' || direction === 'right') {
    return layout.order[index + (direction === 'left' ? -1 : 1)] ?? id;
  }
  const line = photoRow(layout, at.row, direction === 'up' ? -1 : 1);
  if (line === null) {
    return id;
  }
  return line[Math.min(at.col, line.length - 1)] ?? id;
}
