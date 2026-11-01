import { Combobox } from '@base-ui/react/combobox';
import { clsx } from 'clsx';
import { useId, useState } from 'react';

import { attempt, useBackend } from '../../app/backend-context';
import { useBackendQuery } from '../../app/use-backend-query';
import type { LocationId } from '../../bindings/LocationId';
import type { PostLocation } from '../../bindings/PostLocation';
import { locationSearchUrl } from '../../lib/location';
import { Button } from '../../ui/button';
import { Icon } from '../../ui/icon';
import { ConfirmDialog } from '../../ui/sheet';
import { AddLocationDialog, LOCATION_INPUT } from './add-location-dialog';

/** A place from the history, or one of the two ways to add a new one. */
type Choice =
  | { kind: 'place'; location: PostLocation }
  | { kind: 'search'; query: string }
  | { kind: 'link' };

const ITEM =
  'flex h-7 cursor-default items-center gap-2 rounded-md px-2 text-[12.5px] outline-none select-none data-highlighted:bg-accent/20';

function choiceKey(choice: Choice): string {
  return choice.kind === 'place' ? `place:${choice.location.id}` : choice.kind;
}

/**
 * What the list offers for the text typed: a Google search for it on top, then the places in
 * the history whose name contains it. With nothing typed, or the chosen place's name, it offers
 * adding from a link and the whole history.
 */
function choicesFor(query: string, history: readonly PostLocation[], chosen: PostLocation | null) {
  const text = query.trim();
  if (text === '' || query === chosen?.name) {
    return [
      { kind: 'link' },
      ...history.map((location) => ({ kind: 'place', location }) as const),
    ] satisfies Choice[];
  }
  const needle = text.toLocaleLowerCase();
  return [
    { kind: 'search', query: text },
    ...history
      .filter((location) => location.name.toLocaleLowerCase().includes(needle))
      .map((location) => ({ kind: 'place', location }) as const),
  ] satisfies Choice[];
}

function ChoiceLabel({ choice }: { choice: Choice }): React.JSX.Element {
  if (choice.kind === 'place') {
    return <span className="truncate">{choice.location.name}</span>;
  }
  return (
    <>
      <Icon name={choice.kind === 'search' ? 'external' : 'plus'} size={13} />
      <span className="truncate">
        {choice.kind === 'search' ? `Google で「${choice.query}」を検索` : 'リンクから追加'}
      </span>
    </>
  );
}

/**
 * The post's Instagram location, searched from the places entered before. A new place is
 * looked up on Google, then added from the link of its Instagram location page.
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
  const [query, setQuery] = useState(location?.name ?? '');
  const [shown, setShown] = useState(location);
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The input reads the chosen place's name whenever the choice changes, here or elsewhere.
  if (shown?.id !== location?.id || shown?.name !== location?.name) {
    setShown(location);
    setQuery(location?.name ?? '');
  }
  const choices = choicesFor(query, history.data ?? [], location);
  const chosen: Choice | null = location === null ? null : { kind: 'place', location };

  const pick = (choice: Choice | null): void => {
    if (choice?.kind === 'search') {
      void attempt(backend.openExternal(locationSearchUrl(choice.query)));
    }
    if (choice?.kind === 'search' || choice?.kind === 'link') {
      setQuery(location?.name ?? '');
      setAdding(true);
      return;
    }
    void onChoose(choice?.location.id ?? null);
  };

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
        <Combobox.Root<Choice>
          items={choices}
          filter={null}
          value={chosen}
          onValueChange={pick}
          inputValue={query}
          onInputValueChange={setQuery}
          itemToStringLabel={(choice) => (choice.kind === 'place' ? choice.location.name : '')}
          isItemEqualToValue={(item, value) => choiceKey(item) === choiceKey(value)}
          disabled={disabled}
          autoHighlight
        >
          <div className="relative min-w-0 flex-1">
            <Combobox.Input
              id={id}
              placeholder="なし"
              spellCheck={false}
              className={clsx(LOCATION_INPUT, location === null ? null : 'pr-7')}
            />
            {location === null ? null : (
              <Combobox.Clear
                aria-label="場所を外す"
                className="text-ink-3 hover:text-ink absolute top-1/2 right-1 grid size-5 -translate-y-1/2 place-items-center rounded"
              >
                <Icon name="close" size={12} />
              </Combobox.Clear>
            )}
          </div>
          <Combobox.Portal>
            <Combobox.Positioner sideOffset={4} align="start" className="z-50">
              <Combobox.Popup className="border-line-strong bg-raised max-h-72 w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-lg border p-1 shadow-[0_12px_40px_rgb(0_0_0/0.5)] transition-[opacity,scale] duration-150 ease-(--ease-out) data-ending-style:opacity-0 data-starting-style:opacity-0 motion-safe:data-ending-style:scale-97 motion-safe:data-starting-style:scale-97">
                <Combobox.List>
                  {(choice: Choice) => (
                    <Combobox.Item
                      key={choiceKey(choice)}
                      value={choice}
                      className={clsx(ITEM, choice.kind === 'place' ? 'text-ink' : 'text-accent')}
                    >
                      <ChoiceLabel choice={choice} />
                    </Combobox.Item>
                  )}
                </Combobox.List>
              </Combobox.Popup>
            </Combobox.Positioner>
          </Combobox.Portal>
        </Combobox.Root>
        <Button
          tone="quiet"
          icon="trash"
          aria-label="この場所を履歴から削除"
          title="この場所を履歴から削除"
          disabled={disabled || location === null}
          onClick={() => setConfirmDelete(true)}
        />
      </div>
      <AddLocationDialog
        open={adding && !disabled}
        onOpenChange={setAdding}
        onAdded={(added) => {
          setAdding(false);
          void onChoose(added.id);
        }}
      />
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
