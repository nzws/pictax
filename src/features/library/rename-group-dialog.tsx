import { useId, useState } from 'react';

import type { GroupSummary } from '../../bindings/GroupSummary';
import { Button } from '../../ui/button';
import { Sheet } from '../../ui/sheet';

const FORM_ID = 'rename-group-form';

function RenameForm({
  group,
  onRename,
}: {
  group: GroupSummary;
  onRename: (name: string) => void;
}): React.JSX.Element {
  const id = useId();
  const [name, setName] = useState(group.name);
  return (
    <form
      id={FORM_ID}
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim().length > 0) {
          onRename(name.trim());
        }
      }}
    >
      <label htmlFor={`${id}-name`} className="text-ink-2 mb-1 block text-[12px]">
        グループ名
      </label>
      <input
        id={`${id}-name`}
        value={name}
        maxLength={120}
        onChange={(event) => setName(event.target.value)}
        className="border-line bg-well focus:border-accent h-8 w-full rounded-md border px-2.5 text-[13px] outline-none"
      />
    </form>
  );
}

export function RenameGroupDialog({
  group,
  onClose,
  onRename,
}: {
  group: GroupSummary | null;
  onClose: () => void;
  onRename: (name: string) => void;
}): React.JSX.Element {
  return (
    <Sheet
      open={group !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      title="グループ名を変更"
      width="w-[400px]"
      footer={
        <>
          <Button onClick={onClose}>キャンセル</Button>
          <Button tone="primary" type="submit" form={FORM_ID}>
            変更
          </Button>
        </>
      }
    >
      {group === null ? null : <RenameForm key={group.id} group={group} onRename={onRename} />}
    </Sheet>
  );
}
