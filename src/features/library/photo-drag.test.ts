import { describe, expect, it } from 'vitest';

import { groupId, photoId } from '../../lib/ids';
import type { Selection } from '../../lib/selection';
import { groupDropId, parseGroupDropId, photosToDrag, photosToMove } from './photo-drag-logic';

const order = [1, 2, 3, 4, 5].map((value) => photoId(value));
const selection: Selection = {
  ids: new Set([photoId(3), photoId(2)]),
  anchor: photoId(2),
  focus: photoId(3),
};

describe('group drop ids', () => {
  it('round-trips a group id and rejects anything else', () => {
    const id = groupDropId(groupId(7));
    expect(parseGroupDropId(id)).toBe(groupId(7));
    expect(parseGroupDropId('x')).toBeNull();
    expect(parseGroupDropId(null)).toBeNull();
    expect(parseGroupDropId(3)).toBeNull();
  });
});

describe('photosToDrag', () => {
  it('carries the selection, in list order, when the dragged photo is in it', () => {
    expect(photosToDrag(selection, order, photoId(3))).toStrictEqual([photoId(2), photoId(3)]);
  });

  it('carries only the dragged photo when it is not selected', () => {
    expect(photosToDrag(selection, order, photoId(5))).toStrictEqual([photoId(5)]);
  });
});

function groupOf(id: number): ReturnType<typeof groupId> | null {
  return id === 2 ? groupId(9) : groupId(1);
}

describe('photosToMove', () => {
  it('leaves out photos already in the target', () => {
    expect(photosToMove([photoId(2), photoId(3)], groupId(9), groupOf)).toStrictEqual([photoId(3)]);
  });

  it('moves nothing when every photo is already there', () => {
    expect(photosToMove([photoId(2)], groupId(9), groupOf)).toStrictEqual([]);
  });
});
