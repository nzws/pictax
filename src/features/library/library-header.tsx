import { SHORTCUTS } from '../../app/shortcuts';
import { useApp } from '../../app/store';
import type { Scope } from '../../app/store';
import type { GroupId } from '../../bindings/GroupId';
import type { GroupSummary } from '../../bindings/GroupSummary';
import { unhandledGroupsAmong } from '../../lib/archive';
import { formatCount } from '../../lib/format';
import { Button } from '../../ui/button';
import { Segmented } from '../../ui/segmented';
import { usePhotoActions } from './use-photo-actions';

export const CELL_SIZES = { s: 112, m: 168, l: 248 } as const;
type CellSize = keyof typeof CELL_SIZES;

const CELL_OPTIONS = [
  { value: 's', label: '小', title: 'サムネイル小' },
  { value: 'm', label: '中', title: 'サムネイル中' },
  { value: 'l', label: '大', title: 'サムネイル大' },
] as const;

/** Hides a group from the unhandled list, or shows a hidden one there again. */
export function HideGroupButton({
  group,
}: {
  group: GroupSummary | undefined;
}): React.JSX.Element | null {
  const actions = usePhotoActions();
  if (group === undefined) {
    return null;
  }
  const label = group.hidden ? 'このグループを再表示' : 'このグループを非表示';
  return (
    <Button
      size="sm"
      tone="quiet"
      icon={group.hidden ? 'eyeOff' : 'eye'}
      aria-label={label}
      title={group.hidden ? '未対応の一覧に再表示' : '未対応の一覧から非表示'}
      onClick={() => {
        void actions.setGroupHidden(group.id, !group.hidden);
      }}
    />
  );
}

/** Hides every group with photos in the day that is still to deal with. */
function HideDayButton({ shown }: { shown: ReadonlySet<GroupId | null> }): React.JSX.Element {
  const groups = useApp((state) => state.groups);
  const actions = usePhotoActions();
  const unhandled = unhandledGroupsAmong(groups, shown);
  return (
    <Button
      size="sm"
      tone="quiet"
      icon="eyeOff"
      disabled={unhandled.length === 0}
      onClick={() => {
        void actions.hideGroups(unhandled.map((group) => group.id));
      }}
    >
      未対応をすべて非表示
    </Button>
  );
}

/** The list's title bar: its name, size, the group's own actions and the thumbnail size. */
export function LibraryHeader({
  title,
  count,
  scope,
  shownGroups,
  scopeGroup,
  onRename,
  onCompare,
}: {
  title: string;
  count: number;
  scope: Scope;
  /** Groups of the photos in the list. */
  shownGroups: ReadonlySet<GroupId | null>;
  scopeGroup: GroupSummary | undefined;
  onRename: (group: GroupSummary) => void;
  onCompare: (groupId: GroupId) => void;
}): React.JSX.Element {
  const cellSize = useApp((state) => state.thumbnailSize);
  const setCellSize = useApp((state) => state.setThumbnailSize);
  return (
    <div className="border-line flex h-11 shrink-0 items-center gap-3 border-b px-4">
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <h1 className="truncate text-[14px] font-semibold tracking-[-0.01em]">{title}</h1>
        <span className="tabular text-2xs text-ink-3 shrink-0">{formatCount(count)}枚</span>
      </div>
      {scope.kind === 'day' ? <HideDayButton shown={shownGroups} /> : null}
      {scopeGroup === undefined ? null : (
        <>
          <Button size="sm" tone="quiet" icon="pencil" onClick={() => onRename(scopeGroup)}>
            名前を変更
          </Button>
          <Button
            size="sm"
            icon="compare"
            shortcut={SHORTCUTS.library.keys.open}
            onClick={() => onCompare(scopeGroup.id)}
          >
            比較
          </Button>
        </>
      )}
      <Segmented<CellSize>
        label="サムネイルの大きさ"
        className="w-[108px]"
        value={cellSize}
        onChange={setCellSize}
        options={CELL_OPTIONS}
      />
    </div>
  );
}
