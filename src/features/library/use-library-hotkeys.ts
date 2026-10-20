import { useApp } from '../../app/store';
import { useHotkeys } from '../../app/use-hotkeys';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PickStatus } from '../../bindings/PickStatus';
import { neighbour } from '../../lib/grid-layout';
import type { Direction, GridLayout } from '../../lib/grid-layout';
import { EMPTY_SELECTION, select, selectAll, single } from '../../lib/selection';
import { usePhotoActions } from './use-photo-actions';

const ARROWS: Readonly<Record<string, Direction>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

const STATUS_KEYS: Readonly<Record<string, PickStatus>> = {
  p: 'picked',
  x: 'rejected',
  u: 'unreviewed',
};

interface LibraryKeys {
  layout: GridLayout | null;
  /** Photos the status and rating keys act on. */
  targets: readonly PhotoId[];
  onOpen: (id: PhotoId) => void;
  onEdit: (id: PhotoId) => void;
}

/**
 * Culling keys: arrows move (Shift extends), P/X/U judge, 0-5 rate, Enter compares,
 * E edits, ⌘A selects all and Escape clears.
 */
export function useLibraryHotkeys({ layout, targets, onOpen, onEdit }: LibraryKeys): void {
  const selection = useApp((state) => state.selection);
  const setSelection = useApp((state) => state.setSelection);
  const actions = usePhotoActions();
  const order = layout?.order ?? [];
  const { focus } = selection;

  const move = (direction: Direction, extend: boolean): void => {
    const from = focus ?? order[0];
    if (layout === null || from === undefined) {
      return;
    }
    const to = focus === null ? from : neighbour(layout, from, direction);
    setSelection(
      extend ? select(selection, order, { id: to, range: true, toggle: false }) : single(to),
    );
  };

  const hotkeys: Record<string, () => void> = {
    'mod+a': () => setSelection(selectAll(order)),
    Escape: () => setSelection(EMPTY_SELECTION),
    Enter: () => {
      if (focus !== null) {
        onOpen(focus);
      }
    },
    e: () => {
      if (focus !== null) {
        onEdit(focus);
      }
    },
  };
  for (const [key, direction] of Object.entries(ARROWS)) {
    hotkeys[key] = () => move(direction, false);
    hotkeys[`shift+${key}`] = () => move(direction, true);
  }
  for (const [key, status] of Object.entries(STATUS_KEYS)) {
    hotkeys[key] = () => {
      void actions.setStatus(targets, status);
    };
  }
  for (let rating = 0; rating <= 5; rating += 1) {
    hotkeys[String(rating)] = () => {
      for (const id of targets) {
        void actions.setRating(id, rating);
      }
    };
  }
  useHotkeys(hotkeys);
}
