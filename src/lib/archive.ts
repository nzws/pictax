import type { DaySummary } from '../bindings/DaySummary';
import type { GroupId } from '../bindings/GroupId';
import type { GroupSummary } from '../bindings/GroupSummary';

/** A group needs no more attention once it is hidden or went into a post. */
export function isArchived(group: Pick<GroupSummary, 'hidden' | 'posted'>): boolean {
  return group.hidden || group.posted;
}

/** Splits days into those with groups left to deal with and those whose groups are all handled. */
export function partitionDays(
  days: readonly DaySummary[],
  groups: readonly GroupSummary[],
): { active: DaySummary[]; archived: DaySummary[] } {
  const handled = new Map<string, boolean>();
  for (const group of groups) {
    if (group.day !== null) {
      handled.set(group.day, (handled.get(group.day) ?? true) && isArchived(group));
    }
  }
  const active: DaySummary[] = [];
  const archived: DaySummary[] = [];
  for (const day of days) {
    (handled.get(day.day) === true ? archived : active).push(day);
  }
  return { active, archived };
}

/** The groups among `shown` still to deal with; a day lists photos by capture date, and a moved
 * photo can sit in a group dated another day. */
export function unhandledGroupsAmong(
  groups: readonly GroupSummary[],
  shown: ReadonlySet<GroupId | null>,
): GroupSummary[] {
  return groups.filter((group) => shown.has(group.id) && !isArchived(group));
}
