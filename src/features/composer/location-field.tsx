import { useId, useState } from 'react';

import { attempt, useBackend } from '../../app/backend-context';
import { useBackendQuery } from '../../app/use-backend-query';
import type { LocationId } from '../../bindings/LocationId';
import type { PostLocation } from '../../bindings/PostLocation';
import { locationId } from '../../lib/ids';
import { LOCATION_NAME_MAX_CHARS, locationNameError, parseLocationLink } from '../../lib/location';
import { Button } from '../../ui/button';
import { ConfirmDialog } from '../../ui/sheet';

const INPUT =
  'h-7 w-full rounded-md border border-line bg-well px-2.5 text-[12.5px] text-ink outline-none placeholder:text-ink-3 focus:border-accent aria-invalid:border-reject/60 disabled:opacity-60';

/** Pasting the link of an Instagram location page saves the place to the history. */
function AddLocationForm({
  onAdded,
  onCancel,
}: {
  onAdded: (location: PostLocation) => void;
  onCancel: () => void;
}): React.JSX.Element {
  const backend = useBackend();
  const linkId = useId();
  const nameId = useId();
  const [link, setLink] = useState('');
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const parsed = parseLocationLink(link);
  const linkIssue =
    link.trim() === '' || parsed !== null ? null : 'Instagram の場所のリンクではありません';
  const nameIssue = parsed === null ? null : locationNameError(name, parsed);

  const save = async (): Promise<void> => {
    setSaving(true);
    const added = await attempt(backend.invoke('add_location', { link, name }));
    setSaving(false);
    if (added !== undefined) {
      onAdded(added);
    }
  };

  return (
    <form
      aria-label="場所の追加"
      className="border-line mt-2 flex flex-col gap-2 rounded-md border p-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (parsed !== null && nameIssue === null && !saving) {
          void save();
        }
      }}
    >
      <div>
        <label htmlFor={linkId} className="text-2xs text-ink-2 mb-1 block">
          Instagram の場所ページのリンク
        </label>
        <input
          id={linkId}
          value={link}
          placeholder="https://www.instagram.com/explore/locations/…"
          spellCheck={false}
          aria-invalid={linkIssue !== null}
          onChange={(event) => setLink(event.target.value)}
          className={INPUT}
        />
        {linkIssue === null ? null : (
          <p role="alert" className="text-reject text-2xs mt-1">
            {linkIssue}
          </p>
        )}
      </div>
      <div>
        <label htmlFor={nameId} className="text-2xs text-ink-2 mb-1 block">
          名前
        </label>
        <input
          id={nameId}
          value={name}
          placeholder={parsed?.slugName ?? ''}
          maxLength={LOCATION_NAME_MAX_CHARS}
          aria-invalid={nameIssue !== null}
          onChange={(event) => setName(event.target.value)}
          className={INPUT}
        />
        {nameIssue === null ? null : (
          <p role="alert" className="text-reject text-2xs mt-1">
            {nameIssue}
          </p>
        )}
      </div>
      <div className="flex justify-end gap-1.5">
        <Button tone="quiet" onClick={onCancel}>
          キャンセル
        </Button>
        <Button
          type="submit"
          tone="primary"
          disabled={parsed === null || nameIssue !== null || saving}
        >
          追加
        </Button>
      </div>
    </form>
  );
}

/**
 * The post's Instagram location, picked from the places entered before. A new place is added
 * from the link of its Instagram location page.
 */
export function LocationField({
  location,
  disabled,
  onChoose,
}: {
  location: PostLocation | null;
  disabled: boolean;
  onChoose: (id: LocationId | null) => Promise<void>;
}): React.JSX.Element {
  const backend = useBackend();
  const id = useId();
  const history = useBackendQuery('locations', () => backend.invoke('list_locations'), [
    'locationsChanged',
  ]);
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const known = history.data ?? [];
  const choices =
    location === null || known.some((other) => other.id === location.id)
      ? known
      : [location, ...known];

  const remove = async (target: PostLocation): Promise<void> => {
    const removed = await attempt(backend.invoke('delete_location', { locationId: target.id }));
    if (removed !== undefined) {
      await onChoose(null);
    }
  };

  return (
    <div>
      <label htmlFor={id} className="text-ink-2 mb-1.5 block text-[12px] font-semibold">
        場所
      </label>
      <div className="flex items-center gap-1.5">
        <select
          id={id}
          value={location?.id ?? ''}
          disabled={disabled}
          onChange={(event) => {
            const { value } = event.target;
            void onChoose(value === '' ? null : locationId(value));
          }}
          className={INPUT}
        >
          <option value="">なし</option>
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </select>
        <Button
          tone="quiet"
          icon="trash"
          aria-label="この場所を履歴から削除"
          title="この場所を履歴から削除"
          disabled={disabled || location === null}
          onClick={() => setConfirmDelete(true)}
        />
        <Button icon="plus" disabled={disabled || adding} onClick={() => setAdding(true)}>
          追加
        </Button>
      </div>
      {adding && !disabled ? (
        <AddLocationForm
          onCancel={() => setAdding(false)}
          onAdded={(added) => {
            setAdding(false);
            void onChoose(added.id);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="場所を履歴から削除しますか？"
        description={`「${location?.name ?? ''}」を履歴から削除します。この場所を設定した下書きからも外れます。投稿キューにある投稿には影響しません。`}
        confirmLabel="削除"
        onConfirm={() => {
          setConfirmDelete(false);
          if (location !== null) {
            void remove(location);
          }
        }}
      />
    </div>
  );
}
