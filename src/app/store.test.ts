import { describe, expect, it } from 'vitest';

import { groupId, photoId } from '../lib/ids';
import { createAppStore, scopeKey } from './store';

describe('list memory', () => {
  it('forgets a group’s scroll and selection once the group is gone', () => {
    const store = createAppStore();
    const group = { kind: 'group', groupId: groupId(7) } as const;
    store.getState().setScope(group);
    store.getState().setSelection({
      ids: new Set([photoId(1)]),
      anchor: photoId(1),
      focus: photoId(1),
    });
    store.getState().listMemory.anchors.set(scopeKey(group), {
      photoId: photoId(1),
      rowFraction: 0,
    });
    store.getState().setScope({ kind: 'all' });
    expect(store.getState().listMemory.selections[scopeKey(group)]).toBeDefined();

    store.getState().setLists({ groups: [] });

    expect(store.getState().listMemory.selections[scopeKey(group)]).toBeUndefined();
    expect(store.getState().listMemory.anchors.has(scopeKey(group))).toBe(false);
  });
});
