import { clsx } from 'clsx';
import { useEffect, useRef } from 'react';

import { useBackend } from '../../app/backend-context';
import { HOTKEY_TARGET } from '../../app/key-events';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import type { PickStatus } from '../../bindings/PickStatus';
import { FIT_VIEW } from '../../lib/zoom';
import type { ZoomView } from '../../lib/zoom';
import { PhotoImage } from '../../ui/photo-image';
import { usePreviewPath } from './use-preview-path';
import { ZoomableImage } from './zoomable-image';

const STATUS_LABEL: Record<PickStatus, string> = {
  picked: '採用',
  rejected: '除外',
  unreviewed: '未判定',
};

export function Pane({
  photo,
  active,
  recommended,
  onActivate,
  view,
  onViewChange,
}: {
  photo: PhotoSummary;
  active: boolean;
  recommended: boolean;
  onActivate: () => void;
  view: ZoomView;
  onViewChange: (view: ZoomView) => void;
}): React.JSX.Element {
  const backend = useBackend();
  const path = usePreviewPath(photo.id) ?? photo.thumbPath;
  return (
    <button
      type="button"
      onClick={onActivate}
      {...HOTKEY_TARGET}
      aria-pressed={active}
      aria-label={`${photo.fileName}、${STATUS_LABEL[photo.status]}`}
      className={clsx(
        'relative flex min-h-0 min-w-0 flex-1 flex-col rounded-md p-3 text-left',
        active ? 'bg-white/[0.06] ring-1 ring-accent/70' : 'hover:bg-white/[0.03]',
      )}
    >
      <div className={clsx('min-h-0 flex-1', photo.status === 'rejected' && 'opacity-35')}>
        {path === null ? (
          <PhotoImage path={null} alt="" />
        ) : (
          <ZoomableImage
            src={backend.fileUrl(path)}
            alt=""
            view={view}
            resetView={FIT_VIEW}
            onViewChange={onViewChange}
          />
        )}
      </div>
      <div className="text-2xs mt-2.5 flex h-6 items-center gap-2">
        <span className="text-ink-2 truncate">{photo.fileName}</span>
        {recommended ? (
          <span
            className="bg-accent-soft text-accent shrink-0 rounded-sm px-1.5 leading-5"
            title="自動スコア最上位（参考値）"
          >
            おすすめ
          </span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {photo.rating > 0 ? (
            <span className="text-accent">{'★'.repeat(photo.rating)}</span>
          ) : null}
          <span
            className={clsx(
              'rounded-sm px-1.5 leading-5',
              photo.status === 'picked' && 'bg-accent text-accent-ink',
              photo.status === 'rejected' && 'bg-reject/20 text-reject',
              photo.status === 'unreviewed' && 'text-ink-3',
            )}
          >
            {STATUS_LABEL[photo.status]}
          </span>
        </span>
      </div>
    </button>
  );
}

export function Filmstrip({
  photos,
  cursor,
  onPick,
}: {
  photos: readonly PhotoSummary[];
  cursor: number;
  onPick: (index: number) => void;
}): React.JSX.Element {
  const listRef = useRef<HTMLUListElement>(null);
  const activeId = photos[cursor]?.id;
  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>(`[data-photo-id="${activeId}"]`);
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);
  return (
    <ul
      ref={listRef}
      aria-label="フィルムストリップ"
      className="border-line bg-well flex h-[84px] shrink-0 gap-1.5 overflow-x-auto border-t px-3 py-2.5"
    >
      {photos.map((photo, index) => (
        <li key={photo.id} className="h-full shrink-0">
          <button
            type="button"
            data-photo-id={photo.id}
            aria-current={index === cursor ? 'true' : undefined}
            aria-label={`${index + 1}枚目 ${photo.fileName}`}
            onClick={() => onPick(index)}
            className={clsx(
              'relative aspect-[3/2] h-full shrink-0 rounded-[3px] bg-white/5 p-0.5',
              index === cursor ? 'ring-2 ring-accent' : 'hover:bg-white/10',
            )}
          >
            <PhotoImage
              path={photo.thumbPath}
              alt=""
              className={clsx(photo.status === 'rejected' && 'opacity-30')}
            />
            {photo.status === 'picked' ? (
              <span className="border-t-accent absolute top-0 left-0 size-0 border-t-[10px] border-r-[10px] border-r-transparent" />
            ) : null}
          </button>
        </li>
      ))}
    </ul>
  );
}
