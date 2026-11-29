import { clsx } from 'clsx';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { useBackend } from '../../app/backend-context';
import { sameScope, useApp } from '../../app/store';
import type { Scope } from '../../app/store';
import type { GroupId } from '../../bindings/GroupId';
import { folderName, formatCount, formatDay } from '../../lib/format';
import { JOB_STATE } from '../../lib/job-state';
import { Button } from '../../ui/button';
import { Icon } from '../../ui/icon';
import type { IconName } from '../../ui/icon';
import { addLibraryFolder, rescanLibraryFolders } from './empty-library';
import { usePhotoActions } from './use-photo-actions';

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <section className="mt-4 first:mt-1">
      <div className="mb-0.5 flex h-6 items-center justify-between pr-1 pl-2.5">
        <h2 className="text-2xs text-ink-3 font-semibold">{title}</h2>
        {action}
      </div>
      <ul className="flex flex-col gap-px">{children}</ul>
    </section>
  );
}

interface ItemProps {
  icon?: IconName;
  label: string;
  detail?: ReactNode;
  current: boolean;
  marked?: boolean;
  onClick: (event: React.MouseEvent) => void;
  title?: string;
}

function Item({
  icon,
  label,
  detail,
  current,
  marked = false,
  onClick,
  title,
}: ItemProps): React.JSX.Element {
  return (
    <li>
      <button
        type="button"
        aria-current={current ? 'true' : undefined}
        aria-pressed={marked ? true : undefined}
        title={title ?? label}
        onClick={onClick}
        className={clsx(
          'flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2.5 text-left text-[12.5px] transition-colors duration-100',
          current ? 'bg-white/10 text-ink' : 'text-ink-2 hover:bg-white/5 hover:text-ink',
          marked && !current && 'bg-accent-soft text-ink',
        )}
      >
        {icon === undefined ? null : <Icon name={icon} size={15} className="shrink-0 opacity-80" />}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {detail === undefined ? null : (
          <span className="tabular text-2xs text-ink-3 shrink-0">{detail}</span>
        )}
      </button>
    </li>
  );
}

function GroupsSection(): React.JSX.Element {
  const groups = useApp((state) => state.groups);
  const scope = useApp((state) => state.scope);
  const setScope = useApp((state) => state.setScope);
  const actions = usePhotoActions();
  const [marked, setMarked] = useState<readonly GroupId[]>([]);
  const markedSet = new Set(marked);

  const merge = async (): Promise<void> => {
    const merged = await actions.merge(marked);
    setMarked([]);
    if (merged !== undefined) {
      setScope({ kind: 'group', groupId: merged });
    }
  };

  const onClick = (id: GroupId, event: React.MouseEvent): void => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) {
      const base =
        marked.length === 0 && scope.kind === 'group' && scope.groupId !== id
          ? [scope.groupId]
          : marked;
      setMarked(base.includes(id) ? base.filter((other) => other !== id) : [...base, id]);
      return;
    }
    setMarked([]);
    setScope({ kind: 'group', groupId: id });
  };

  return (
    <Section title={`グループ ${groups.length > 0 ? groups.length : ''}`}>
      {groups.map((group) => (
        <Item
          key={group.id}
          icon="stack"
          label={group.name}
          current={sameScope(scope, { kind: 'group', groupId: group.id })}
          marked={markedSet.has(group.id)}
          title={`${group.name}（⌘クリックで複数選択）`}
          detail={
            <>
              {group.pickedCount > 0 ? (
                <span className="text-accent mr-1.5">{group.pickedCount}</span>
              ) : null}
              {group.photoCount}
            </>
          }
          onClick={(event) => {
            onClick(group.id, event);
          }}
        />
      ))}
      {marked.length >= 2 ? (
        <li className="bg-accent-soft mt-1.5 flex items-center gap-2 rounded-md px-2.5 py-1.5">
          <span className="text-2xs text-ink flex-1">{marked.length}件選択中</span>
          <Button size="sm" tone="quiet" onClick={() => setMarked([])}>
            解除
          </Button>
          <Button
            size="sm"
            tone="primary"
            icon="merge"
            onClick={() => {
              void merge();
            }}
          >
            統合
          </Button>
        </li>
      ) : null}
    </Section>
  );
}

/** Folders, shooting days, groups and drafts; picking one scopes the grid. */
export function Sidebar(): React.JSX.Element {
  const backend = useBackend();
  const roots = useApp((state) => state.roots);
  const days = useApp((state) => state.days);
  const groups = useApp((state) => state.groups);
  const drafts = useApp((state) => state.drafts);
  const jobs = useApp((state) => state.jobs);
  const scope = useApp((state) => state.scope);
  const setScope = useApp((state) => state.setScope);
  const navigate = useApp((state) => state.navigate);
  const total = days.reduce((sum, day) => sum + day.photoCount, 0);
  const picked = groups.reduce((sum, group) => sum + group.pickedCount, 0);
  const unhandled = groups
    .filter((group) => !group.hidden && !group.posted)
    .reduce((sum, group) => sum + group.photoCount, 0);
  const is = (candidate: Scope): boolean => sameScope(scope, candidate);

  return (
    <nav
      aria-label="ライブラリ"
      className="border-line bg-chrome h-full overflow-y-auto border-r px-2 pt-2 pb-20"
    >
      <Section title="ライブラリ">
        <Item
          icon="photo"
          label="すべての写真"
          detail={formatCount(total)}
          current={is({ kind: 'all' })}
          onClick={() => setScope({ kind: 'all' })}
        />
        <Item
          icon="flag"
          label="採用した写真"
          detail={formatCount(picked)}
          current={is({ kind: 'picked' })}
          onClick={() => setScope({ kind: 'picked' })}
        />
        <Item
          icon="eye"
          label="未対応"
          title="非表示にしたグループと投稿キューに入れたグループを除いた写真"
          detail={formatCount(unhandled)}
          current={is({ kind: 'unhandled' })}
          onClick={() => setScope({ kind: 'unhandled' })}
        />
      </Section>
      <Section
        title="フォルダ"
        action={
          <div className="flex items-center">
            {roots.length > 0 ? (
              <Button
                size="sm"
                tone="quiet"
                icon="rotateCw"
                aria-label="フォルダを再スキャン"
                title="フォルダを再スキャン"
                onClick={() => {
                  void rescanLibraryFolders(backend, roots);
                }}
              />
            ) : null}
            <Button
              size="sm"
              tone="quiet"
              icon="folderPlus"
              aria-label="フォルダを追加"
              title="フォルダを追加"
              onClick={() => {
                void addLibraryFolder(backend);
              }}
            />
          </div>
        }
      >
        {roots.length === 0 ? (
          <li className="text-2xs text-ink-3 px-2.5 py-1">フォルダなし</li>
        ) : null}
        {roots.map((root) => (
          <Item
            key={root.id}
            icon="folder"
            label={folderName(root.path)}
            title={root.path}
            detail={formatCount(root.photoCount)}
            current={is({ kind: 'root', rootId: root.id })}
            onClick={() => setScope({ kind: 'root', rootId: root.id })}
          />
        ))}
      </Section>
      {days.length > 0 ? (
        <Section title="撮影日">
          {days.map((day) => (
            <Item
              key={day.day}
              icon="calendar"
              label={formatDay(day.day)}
              detail={formatCount(day.photoCount)}
              current={is({ kind: 'day', day: day.day })}
              onClick={() => setScope({ kind: 'day', day: day.day })}
            />
          ))}
        </Section>
      ) : null}
      {groups.length > 0 ? <GroupsSection /> : null}
      <Section title="下書き">
        {drafts.length === 0 ? (
          <li className="text-2xs text-ink-3 px-2.5 py-1 leading-relaxed">下書きなし</li>
        ) : null}
        {drafts.map((draft) => {
          const job = jobs.find((candidate) => candidate.id === draft.activeJobId);
          return (
            <Item
              key={draft.id}
              icon="send"
              label={draft.title}
              detail={job === undefined ? `${draft.photoIds.length}枚` : JOB_STATE[job.state].label}
              current={false}
              onClick={() => navigate({ kind: 'composer', draftId: draft.id })}
            />
          );
        })}
      </Section>
    </nav>
  );
}
