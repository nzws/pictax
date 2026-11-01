import { useId, useState } from 'react';

import { attempt, useBackend } from '../../app/backend-context';
import type { PostLocation } from '../../bindings/PostLocation';
import { LOCATION_NAME_MAX_CHARS, locationNameError, parseLocationLink } from '../../lib/location';
import { Button } from '../../ui/button';
import { Sheet } from '../../ui/sheet';

export const LOCATION_INPUT =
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
      className="flex flex-col gap-3"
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
          className={LOCATION_INPUT}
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
          className={LOCATION_INPUT}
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

/** The dialog that adds a place to the history from its Instagram location page. */
export function AddLocationDialog({
  open,
  onOpenChange,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: (location: PostLocation) => void;
}): React.JSX.Element {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="場所の追加"
      description="Instagram の場所ページのリンクを貼り付けます。"
      width="w-[440px]"
    >
      <AddLocationForm onAdded={onAdded} onCancel={() => onOpenChange(false)} />
    </Sheet>
  );
}
