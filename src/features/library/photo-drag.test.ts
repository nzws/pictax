import { describe, expect, it } from 'vitest';

import { groupId, photoId } from '../../lib/ids';
import type { Selection } from '../../lib/selection';
import {
  dropGroup,
  groupDropId,
  onlyVisible,
  photosToDrag,
  photosToMove,
} from './photo-drag-logic';

const order = [1, 2, 3, 4, 5].map((value) => photoId(value));
const selection: Selection = {
  ids: new Set([photoId(3), photoId(2)]),
  anchor: photoId(2),
  focus: photoId(3),
};

describe('group drop targets', () => {
  it('gives each surface its own id', () => {
    expect(groupDropId(groupId(7), 'sidebar')).not.toBe(groupDropId(groupId(7), 'header'));
  });

  it('reads the group from the droppable data and rejects anything else', () => {
    expect(dropGroup({ groupId: 7 })).toBe(groupId(7));
    expect(dropGroup({ groupId: 'x' })).toBeNull();
    expect(dropGroup(null)).toBeNull();
    expect(dropGroup({})).toBeNull();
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

describe('onlyVisible', () => {
  it('drops targets that are not on screen under the pointer', () => {
    const shown = document.createElement('li');
    const label = document.createElement('span');
    shown.append(label);
    const clipped = document.createElement('div');
    const nodes = { shown, clipped, unmounted: null };
    const nodeOf = (id: keyof typeof nodes): HTMLElement | null => nodes[id];

    const kept = onlyVisible<keyof typeof nodes>(['clipped', 'shown', 'unmounted'], nodeOf, [
      label,
    ]);

    expect(kept).toStrictEqual(['shown']);
  });
});
