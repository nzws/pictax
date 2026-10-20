import { Menu } from '@base-ui/react/menu';
import { clsx } from 'clsx';
import { useId } from 'react';
import type { ReactNode } from 'react';

import { useBackend } from '../../app/backend-context';
import { SHORTCUTS, ariaKeyshortcuts, withKey } from '../../app/shortcuts';
import { useApp } from '../../app/store';
import { useBackendQuery } from '../../app/use-backend-query';
import type { GroupId } from '../../bindings/GroupId';
import type { PhotoDetail } from '../../bindings/PhotoDetail';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PickStatus } from '../../bindings/PickStatus';
import { formatBytes, formatDateTime } from '../../lib/format';
import { Button } from '../../ui/button';
import { Icon } from '../../ui/icon';
import { PhotoImage } from '../../ui/photo-image';
import { Segmented } from '../../ui/segmented';
import { usePhotoActions } from './use-photo-actions';

const KEYS = SHORTCUTS.library.keys;

const STATUS_OPTIONS = [
  { value: 'picked', label: '採用', shortcut: KEYS.pick },
  { value: 'unreviewed', label: '未判定', shortcut: KEYS.unreview },
  { value: 'rejected', label: '除外', shortcut: KEYS.reject },
] as const;

function Row({ label, children }: { label: string; children: ReactNode }): React.JSX.Element {
  return (
    <div className="grid grid-cols-[72px_1fr] gap-2 py-[3px]">
      <dt className="text-ink-3">{label}</dt>
      <dd className="tabular text-ink-2 min-w-0 truncate">{children}</dd>
    </div>
  );
}

function Exif({ detail }: { detail: PhotoDetail }): React.JSX.Element {
  const { summary } = detail;
  const exposure = [
    detail.focalLengthMm === null ? null : `${detail.focalLengthMm}mm`,
    detail.aperture === null ? null : `f/${detail.aperture}`,
    detail.exposureTime === null ? null : `${detail.exposureTime}s`,
    detail.iso === null ? null : `ISO ${detail.iso}`,
  ].filter((part): part is string => part !== null);
  return (
    <dl className="text-[12px]">
      <Row label="撮影日時">
        {summary.shotAt === null ? '不明' : formatDateTime(summary.shotAt)}
      </Row>
      <Row label="カメラ">{detail.camera ?? '不明'}</Row>
      <Row label="レンズ">{detail.lens ?? '不明'}</Row>
      <Row label="露出">{exposure.length === 0 ? '不明' : exposure.join('  ')}</Row>
      <Row label="サイズ">
        {summary.width === null || summary.height === null
          ? '不明'
          : `${summary.width} × ${summary.height}`}
        {'  '}
        {formatBytes(detail.fileSize)}
      </Row>
      <Row label="位置情報">
        {detail.gpsLat === null || detail.gpsLon === null
          ? 'なし'
          : `${detail.gpsLat.toFixed(4)}, ${detail.gpsLon.toFixed(4)}`}
      </Row>
      <Row label="ファイル">
        <span title={detail.sourcePath}>{detail.sourcePath}</span>
      </Row>
    </dl>
  );
}

function RatingPicker({
  rating,
  onRate,
}: {
  rating: number;
  onRate: (rating: number) => void;
}): React.JSX.Element {
  const name = useId();
  return (
    <fieldset className="flex items-center gap-0.5">
      <legend className="sr-only">評価（再選択で解除）</legend>
      {[1, 2, 3, 4, 5].map((value) => {
        const key = {
          ...KEYS.rate,
          chords: KEYS.rate.chords.filter((chord) => chord === String(value)),
        };
        return (
          <label
            key={value}
            title={withKey(`星${value}つ`, key)}
            className={clsx(
              'grid size-6 cursor-pointer place-items-center rounded transition-colors duration-100 hover:bg-white/6 has-focus-visible:outline-2 has-focus-visible:outline-accent',
              value <= rating ? 'text-accent' : 'text-ink-3',
            )}
          >
            <input
              type="radio"
              name={name}
              value={value}
              checked={rating === value}
              aria-label={`星${value}つ`}
              aria-keyshortcuts={ariaKeyshortcuts(key)}
              onChange={() => onRate(value)}
              onClick={() => {
                if (rating === value) {
                  onRate(0);
                }
              }}
              className="sr-only"
            />
            <Icon name="star" size={15} />
          </label>
        );
      })}
    </fieldset>
  );
}

function MoveMenu({
  photoIds,
  currentGroup,
}: {
  photoIds: readonly PhotoId[];
  currentGroup: GroupId | null;
}): React.JSX.Element {
  const groups = useApp((state) => state.groups);
  const actions = usePhotoActions();
  const item =
    'flex h-7 cursor-default items-center rounded-md px-2.5 text-[12.5px] text-ink-2 outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-ink';
  return (
    <Menu.Root>
      <Menu.Trigger className="press border-line bg-raised hover:bg-hover inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] transition-[background-color,transform] duration-150">
        <Icon name="move" size={15} />
        グループを移動
        <Icon name="chevronDown" size={12} className="text-ink-3" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={4} align="start" className="z-50">
          <Menu.Popup className="border-line-strong bg-raised max-h-80 min-w-56 origin-(--transform-origin) overflow-y-auto rounded-lg border p-1 shadow-[0_12px_40px_rgb(0_0_0/0.5)] transition-[opacity,scale] duration-150 ease-(--ease-out) data-ending-style:opacity-0 data-starting-style:opacity-0 motion-safe:data-ending-style:scale-97 motion-safe:data-starting-style:scale-97">
            <Menu.Item
              className={item}
              onClick={() => {
                void actions.move(photoIds, null);
              }}
            >
              新規グループ
            </Menu.Item>
            <Menu.Separator className="bg-line mx-2 my-1 h-px" />
            {groups
              .filter((group) => group.id !== currentGroup)
              .map((group) => (
                <Menu.Item
                  key={group.id}
                  className={item}
                  onClick={() => {
                    void actions.move(photoIds, group.id);
                  }}
                >
                  <span className="truncate">{group.name}</span>
                </Menu.Item>
              ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

interface InspectorProps {
  focus: PhotoId | null;
  targets: readonly PhotoId[];
  onCompare: (id: PhotoId) => void;
  onEdit: (id: PhotoId) => void;
  onCreateDraft: () => void;
  canCreateDraft: boolean;
}

/** Details of the focused photo, its pick state, and actions on the whole selection. */
export function Inspector({
  focus,
  targets,
  onCompare,
  onEdit,
  onCreateDraft,
  canCreateDraft,
}: InspectorProps): React.JSX.Element {
  const backend = useBackend();
  const actions = usePhotoActions();
  const groups = useApp((state) => state.groups);
  const detail = useBackendQuery(
    `photo:${focus ?? 'none'}`,
    () =>
      focus === null ? Promise.resolve(null) : backend.invoke('get_photo', { photoId: focus }),
    ['photosChanged'],
  );
  const photo = detail.data ?? null;
  const summary = photo?.summary ?? null;
  const group = groups.find((candidate) => candidate.id === summary?.groupId);
  const many = targets.length > 1;

  return (
    <aside
      aria-label="写真の情報"
      className="border-line bg-chrome flex h-full flex-col overflow-y-auto border-l"
    >
      {summary === null ? (
        <div className="text-ink-3 grid flex-1 place-items-center px-6 text-center text-[12px] leading-relaxed">
          写真未選択
        </div>
      ) : (
        <>
          <div className="bg-surround aspect-[4/3] p-3">
            <PhotoImage path={summary.thumbPath} alt={summary.fileName} />
          </div>
          <div className="flex flex-col gap-4 p-3.5">
            <div>
              <h2 className="truncate text-[13px] font-semibold" title={summary.fileName}>
                {many ? `${targets.length}枚選択中` : summary.fileName}
              </h2>
              <p className="text-2xs text-ink-3 mt-0.5 truncate">
                {group === undefined ? 'グループなし' : group.name}
              </p>
            </div>
            <Segmented<PickStatus>
              label={many ? '選択した写真の判定' : '判定'}
              options={STATUS_OPTIONS}
              value={summary.status}
              onChange={(status) => {
                void actions.setStatus(targets, status);
              }}
            />
            {many ? null : (
              <RatingPicker
                rating={summary.rating}
                onRate={(rating) => {
                  void actions.setRating(summary.id, rating);
                }}
              />
            )}
            <div className="flex flex-wrap gap-1.5">
              {summary.groupId === null ? null : (
                <Button icon="compare" onClick={() => onCompare(summary.id)} shortcut={KEYS.open}>
                  比較
                </Button>
              )}
              <Button icon="sliders" onClick={() => onEdit(summary.id)} shortcut={KEYS.edit}>
                編集
              </Button>
              <MoveMenu photoIds={targets} currentGroup={summary.groupId} />
              {summary.groupId === null || many || group?.coverPhotoId === summary.id ? null : (
                <Button
                  icon="split"
                  title="この写真以降を新規グループに分割"
                  onClick={() => {
                    if (summary.groupId !== null) {
                      void actions.split(summary.groupId, summary.id);
                    }
                  }}
                >
                  ここで分割
                </Button>
              )}
            </div>
            <Button tone="primary" icon="send" disabled={!canCreateDraft} onClick={onCreateDraft}>
              採用写真で下書きを作成
            </Button>
            <div className="border-line border-t pt-3">
              {photo === null ? null : <Exif detail={photo} />}
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
