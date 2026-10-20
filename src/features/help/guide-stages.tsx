import { clsx } from 'clsx';
import type { ReactNode } from 'react';

import { JOB_STATE } from '../../lib/job-state';
import { Icon } from '../../ui/icon';
import { Picked, Shot, SidebarHeading, SidebarRow, Window } from './guide-stage-parts';

/** Miniatures of the app's own screens, one per guide step. */

export function FolderStage(): React.JSX.Element {
  return (
    <Window className="flex h-[168px] w-[400px] flex-col">
      <div className="border-line bg-well text-ink-2 flex h-6 shrink-0 items-center justify-end gap-2 border-b px-2.5 text-[9px]">
        読み込み中
        <span className="h-[3px] w-16 overflow-hidden rounded-full bg-white/10">
          <span className="bg-accent block h-full w-3/5 rounded-full" />
        </span>
        <span className="tabular">208 / 342</span>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="border-line w-[132px] shrink-0 border-r p-1.5">
          <SidebarHeading>ライブラリ</SidebarHeading>
          <SidebarRow icon="photo" label="すべての写真" current />
          <SidebarHeading
            action={
              <span className="ring-accent text-accent bg-accent-soft -mr-0.5 grid size-4 place-items-center rounded ring-1">
                <Icon name="folderPlus" size={11} />
              </span>
            }
          >
            フォルダ
          </SidebarHeading>
          <SidebarRow icon="folder" label="Finland 2026" />
        </div>
        <div className="grid flex-1 grid-cols-4 content-start gap-1 p-2">
          {Array.from({ length: 8 }, (_, index) => (
            <Shot key={index} tone={index} className="aspect-[3/2]" />
          ))}
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="aspect-[3/2] rounded-[3px] bg-white/[0.04]" />
          ))}
        </div>
      </div>
    </Window>
  );
}

export function LibraryStage(): React.JSX.Element {
  return (
    <Window className="flex h-[168px] w-[480px]">
      <div className="border-line w-[112px] shrink-0 border-r p-1.5">
        <SidebarHeading>撮影日</SidebarHeading>
        <SidebarRow icon="calendar" label="3月14日" />
        <SidebarRow icon="calendar" label="3月15日" />
        <SidebarHeading>グループ</SidebarHeading>
        <SidebarRow icon="stack" label="ヘルシンキ大聖堂" current />
        <SidebarRow icon="stack" label="港の朝" />
      </div>
      <div className="min-w-0 flex-1 p-2">
        <div className="text-ink-2 mb-1 text-[9px] font-semibold">ヘルシンキ大聖堂</div>
        <div className="grid grid-cols-5 gap-1">
          {Array.from({ length: 5 }, (_, index) => (
            <Shot
              key={index}
              tone={index}
              className={clsx('aspect-[3/2]', index === 1 && 'ring-accent ring-2')}
            >
              {index === 1 ? <Picked className="right-0.5 bottom-0.5" /> : null}
            </Shot>
          ))}
        </div>
        <div className="text-ink-2 mt-2 mb-1 text-[9px] font-semibold">港の朝</div>
        <div className="grid grid-cols-5 gap-1">
          {Array.from({ length: 3 }, (_, index) => (
            <Shot key={index} tone={index + 3} className="aspect-[3/2]" />
          ))}
        </div>
      </div>
      <div className="border-line w-[96px] shrink-0 space-y-1.5 border-l p-2">
        <Shot tone={1} className="aspect-[3/2]" />
        <div className="h-1.5 w-4/5 rounded-full bg-white/10" />
        <div className="h-1.5 w-3/5 rounded-full bg-white/10" />
        <div className="h-1.5 w-2/3 rounded-full bg-white/10" />
      </div>
    </Window>
  );
}

export function CompareStage(): React.JSX.Element {
  return (
    <Window className="flex h-[168px] w-[440px] flex-col">
      <div className="flex min-h-0 flex-1 gap-1.5 p-2">
        <div className="ring-accent/70 flex flex-1 flex-col rounded bg-white/[0.06] p-1.5 ring-1">
          <Shot tone={0} className="min-h-0 flex-1" />
          <div className="mt-1 flex h-3.5 items-center justify-end gap-1 text-[9px]">
            <span className="text-accent">★★★★</span>
            <span className="bg-accent text-accent-ink rounded-[2px] px-1 leading-[13px] font-semibold">
              採用
            </span>
          </div>
        </div>
        <div className="flex flex-1 flex-col p-1.5">
          <Shot tone={2} className="min-h-0 flex-1 opacity-35" />
          <div className="mt-1 flex h-3.5 items-center justify-end text-[9px]">
            <span className="bg-reject/20 text-reject rounded-[2px] px-1 leading-[13px]">除外</span>
          </div>
        </div>
      </div>
      <div className="border-line bg-well flex h-8 shrink-0 items-center gap-1 border-t px-2">
        {Array.from({ length: 7 }, (_, index) => (
          <Shot
            key={index}
            tone={index}
            className={clsx('h-5 w-8', index === 0 ? 'ring-accent ring-1' : 'opacity-70')}
          />
        ))}
      </div>
    </Window>
  );
}

function MiniSlider({ label, at }: { label: string; at: number }): React.JSX.Element {
  return (
    <div>
      <div className="text-ink-2 mb-1 text-[9px]">{label}</div>
      <div className="relative h-[3px] rounded-full bg-white/10">
        <span
          className="bg-ink absolute top-1/2 size-2 -translate-1/2 rounded-full"
          style={{ left: `${at}%` }}
        />
      </div>
    </div>
  );
}

export function EditStage(): React.JSX.Element {
  return (
    <Window className="flex h-[168px] w-[440px]">
      <div className="bg-surround grid flex-1 place-items-center p-3">
        <div className="relative aspect-[3/2] w-[220px] rotate-[-2deg]">
          <Shot tone={0} className="absolute inset-0" />
          <div className="absolute inset-[10%_8%] border border-white/80 shadow-[0_0_0_999px_rgb(0_0_0/0.45)]">
            <div className="absolute inset-y-0 left-1/3 w-px bg-white/25" />
            <div className="absolute inset-y-0 left-2/3 w-px bg-white/25" />
            <div className="absolute inset-x-0 top-1/3 h-px bg-white/25" />
            <div className="absolute inset-x-0 top-2/3 h-px bg-white/25" />
          </div>
        </div>
      </div>
      <div className="border-line w-[132px] shrink-0 space-y-2.5 border-l p-2.5">
        <div className="text-ink-3 text-[9px] font-semibold">色</div>
        <MiniSlider label="露出" at={62} />
        <MiniSlider label="コントラスト" at={55} />
        <MiniSlider label="彩度" at={44} />
        <MiniSlider label="色温度" at={58} />
      </div>
    </Window>
  );
}

export function DraftStage(): React.JSX.Element {
  return (
    <Window className="flex h-[168px] w-[440px] flex-col gap-2 p-3">
      <div className="flex gap-2">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="flex w-[72px] flex-col gap-1">
            <Shot
              tone={index * 2}
              className={clsx('aspect-[4/5]', index === 0 && 'ring-accent ring-2')}
            />
            <span
              className={clsx(
                'tabular text-[9px]',
                index === 0 ? 'text-accent font-semibold' : 'text-ink-3',
              )}
            >
              {index === 0 ? '1 カバー' : `${index + 1}`}
            </span>
          </div>
        ))}
      </div>
      <div className="border-line bg-well flex-1 space-y-1.5 rounded border p-2">
        <div className="text-ink-2 text-[9px]">ヘルシンキの朝。 #helsinki #finland</div>
        <div className="h-1.5 w-1/2 rounded-full bg-white/10" />
      </div>
    </Window>
  );
}

function QueueRow({
  title,
  children,
  highlight = false,
}: {
  title: string;
  children: ReactNode;
  highlight?: boolean;
}): React.JSX.Element {
  return (
    <div
      className={clsx(
        'border-line flex h-9 items-center gap-2 border-b px-2.5 last:border-b-0',
        highlight && 'bg-accent-soft',
      )}
    >
      <Shot tone={title.length} className="h-6 w-5 shrink-0" />
      <span className="text-ink min-w-0 flex-1 truncate text-[10px]">{title}</span>
      {children}
    </div>
  );
}

export function QueueStage(): React.JSX.Element {
  return (
    <Window className="w-[400px]">
      <QueueRow title="港の朝">
        <span className="text-ink-2 text-[9px]">{JOB_STATE.rendering.label}</span>
        <span className="h-[3px] w-12 overflow-hidden rounded-full bg-white/10">
          <span className="bg-ink-2 block h-full w-2/5 rounded-full" />
        </span>
      </QueueRow>
      <QueueRow title="ヘルシンキ大聖堂" highlight>
        <span className="text-accent flex items-center gap-1 text-[9px] font-semibold">
          <span className="bg-accent size-1 rounded-full" />
          {JOB_STATE.awaitingApproval.label}
        </span>
        <span className="bg-accent text-accent-ink rounded-[3px] px-1.5 text-[9px] leading-4 font-semibold">
          公開する
        </span>
      </QueueRow>
      <QueueRow title="サーリセルカの森">
        <span className="text-ok flex items-center gap-0.5 text-[9px]">
          <Icon name="check" size={10} />
          {JOB_STATE.published.label}
        </span>
      </QueueRow>
      <div className="border-line bg-well text-ink-2 flex h-6 items-center gap-1.5 border-t px-2.5 text-[9px] font-semibold">
        <Icon name="queue" size={10} />
        投稿キュー
      </div>
    </Window>
  );
}
