import { describe, expect, it } from 'vitest';

import { photoId } from './ids';
import { press, single } from './selection';
import type { Selection } from './selection';

const order = [1, 2, 3, 4].map((value) => photoId(value));
const three: Selection = {
  ids: new Set([photoId(1), photoId(2), photoId(3)]),
  anchor: photoId(1),
  focus: photoId(3),
};

describe('press', () => {
  it('keeps a multi-selection when one of its photos is pressed', () => {
    const result = press(three, order, { id: photoId(2), range: false, toggle: false });

    expect([...result.next.ids]).toStrictEqual([photoId(1), photoId(2), photoId(3)]);
    expect(result.next.focus).toBe(photoId(2));
    expect(result.collapseOnClick).toBe(true);
  });

  it('selects only an unselected photo that is pressed', () => {
    const result = press(three, order, { id: photoId(4), range: false, toggle: false });

    expect(result.next).toStrictEqual(single(photoId(4)));
    expect(result.collapseOnClick).toBe(false);
  });

  it('still toggles with Command', () => {
    const result = press(three, order, { id: photoId(2), range: false, toggle: true });

    expect([...result.next.ids]).toStrictEqual([photoId(1), photoId(3)]);
    expect(result.collapseOnClick).toBe(false);
  });
});
