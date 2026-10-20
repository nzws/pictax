import { describe, expect, it } from 'vitest';

import type { GroupId } from '../bindings/GroupId';
import type { PhotoSummary } from '../bindings/PhotoSummary';
import { buildGridLayout, neighbour } from './grid-layout';
import type { GridLayout } from './grid-layout';
import { groupId, photoId, rootId } from './ids';
import { select, single } from './selection';

function photo(id: number, group: number | null): PhotoSummary {
  return {
    id: photoId(id),
    rootId: rootId(1),
    fileName: `P${id}.JPG`,
    format: 'jpeg',
    importState: 'ready',
    shotAt: null,
    width: 6000,
    height: 4000,
    hasGps: false,
    status: 'unreviewed',
    rating: 0,
    groupId: group === null ? null : groupId(group),
    thumbPath: null,
    score: null,
    edited: false,
  };
}

const PHOTOS = [photo(1, 1), photo(2, 1), photo(3, 1), photo(4, 1), photo(5, 1), photo(6, 2)];
const SECTIONS = new Map<GroupId, { name: string; pickedCount: number }>([
  [groupId(1), { name: '港', pickedCount: 1 }],
  [groupId(2), { name: '森', pickedCount: 0 }],
]);

/** Header titles and photo id rows, the way the grid reads top to bottom. */
function outline(layout: GridLayout): (string | number[])[] {
  return layout.rows.map((row) => (row.kind === 'header' ? row.title : row.ids.map(Number)));
}

describe('grid layout', () => {
  it('starts each group on a new row under its header', () => {
    const layout = buildGridLayout(PHOTOS, 3, SECTIONS);
    expect(outline(layout)).toStrictEqual(['港', [1, 2, 3], [4, 5], '森', [6]]);
  });

  it('moves by column within a group and clamps short rows', () => {
    const layout = buildGridLayout(PHOTOS, 3, SECTIONS);
    expect(neighbour(layout, photoId(3), 'down')).toBe(photoId(5));
    expect(neighbour(layout, photoId(5), 'down')).toBe(photoId(6));
    expect(neighbour(layout, photoId(6), 'up')).toBe(photoId(4));
    expect(neighbour(layout, photoId(3), 'right')).toBe(photoId(4));
    expect(neighbour(layout, photoId(1), 'left')).toBe(photoId(1));
  });
});

describe('selection', () => {
  const order = PHOTOS.map((item) => item.id);

  it('extends a range from the anchor with Shift and toggles with Command', () => {
    const ranged = select(single(photoId(2)), order, {
      id: photoId(4),
      range: true,
      toggle: false,
    });
    expect([...ranged.ids].map(Number)).toStrictEqual([2, 3, 4]);
    const toggled = select(ranged, order, { id: photoId(3), range: false, toggle: true });
    expect([...toggled.ids].map(Number)).toStrictEqual([2, 4]);
  });
});
