import { describe, expect, it } from 'vitest';

import type { DaySummary } from '../bindings/DaySummary';
import type { GroupSummary } from '../bindings/GroupSummary';
import { isArchived, partitionDays, unhandledGroupsOfDay } from './archive';
import { groupId } from './ids';

function group(
  id: number,
  shotDay: string | null,
  state: Partial<GroupSummary> = {},
): GroupSummary {
  return {
    id: groupId(id),
    name: `g${id}`,
    kind: 'auto',
    day: shotDay,
    photoCount: 1,
    pickedCount: 0,
    coverPhotoId: null,
    recommendedPhotoId: null,
    hidden: false,
    posted: false,
    ...state,
  };
}

function daySummary(value: string): DaySummary {
  return { day: value, photoCount: 1 };
}

describe('isArchived', () => {
  it('archives hidden and posted groups only', () => {
    expect(isArchived({ hidden: true, posted: false })).toBe(true);
    expect(isArchived({ hidden: false, posted: true })).toBe(true);
    expect(isArchived({ hidden: false, posted: false })).toBe(false);
  });
});

describe('partitionDays', () => {
  it('archives a day once every group of it is handled', () => {
    const days = ['2026-03-14', '2026-03-15', '2026-03-16', '2026-03-17'].map((value) =>
      daySummary(value),
    );
    const groups = [
      group(1, '2026-03-14', { hidden: true }),
      group(2, '2026-03-14', { posted: true }),
      group(3, '2026-03-15'),
      group(4, '2026-03-15', { hidden: true }),
      group(5, '2026-03-17', { hidden: true }),
    ];

    const { active, archived } = partitionDays(days, groups);

    expect(active.map((entry) => entry.day)).toStrictEqual(['2026-03-15', '2026-03-16']);
    expect(archived.map((entry) => entry.day)).toStrictEqual(['2026-03-14', '2026-03-17']);
  });
});

describe('unhandledGroupsOfDay', () => {
  it('lists the day’s groups that are neither hidden nor posted', () => {
    const groups = [
      group(1, '2026-03-14'),
      group(2, '2026-03-14', { hidden: true }),
      group(3, '2026-03-15'),
    ];
    expect(unhandledGroupsOfDay(groups, '2026-03-14').map((entry) => entry.id)).toStrictEqual([1]);
  });
});
