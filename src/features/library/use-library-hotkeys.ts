import { useShortcuts } from '../../app/shortcuts';
import { useApp } from '../../app/store';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PickStatus } from '../../bindings/PickStatus';
import { neighbour } from '../../lib/grid-layout';
import type { Direction, GridLayout } from '../../lib/grid-layout';
import { EMPTY_SELECTION, select, selectAll, single } from '../../lib/selection';
import { usePhotoActions } from './use-photo-actions';

const DIRECTIONS: Readonly<Record<string, Direction>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

interface LibraryKeys {
  layout: GridLayout | null;
  /** Photos the status and rating keys act on. */
  targets: readonly PhotoId[];
  onOpen: (id: PhotoId) => void;
  onEdit: (id: PhotoId) => void;
  onToggleHidden: () => void;
}

/**
 * Culling keys: arrows move (Shift extends), P/X/U judge, 0-5 rate, Enter compares,
 * E edits, H hides the focused group, ⌘A selects all and Escape clears.
 */
export function useLibraryHotkeys({
  layout,
  targets,
  onOpen,
  onEdit,
  onToggleHidden,
}: LibraryKeys): void {
  const selection = useApp((state) => state.selection);
  const setSelection = useApp((state) => state.setSelection);
  const actions = usePhotoActions();
  const order = layout?.order ?? [];
  const { focus } = selection;

  const step = (direction: Direction, extend: boolean): void => {
    const from = focus ?? order[0];
    if (layout === null || from === undefined) {
      return;
    }
    const to = focus === null ? from : neighbour(layout, from, direction);
    setSelection(
      extend ? select(selection, order, { id: to, range: true, toggle: false }) : single(to),
    );
  };

  const move = (chord: string, extend: boolean): void => {
    const direction = DIRECTIONS[chord.replace('shift+', '')];
    if (direction !== undefined) {
      step(direction, extend);
    }
  };
  const judge = (status: PickStatus): void => {
    void actions.setStatus(targets, status);
  };

  useShortcuts('library', {
    move: ({ chord }) => move(chord, false),
    extend: ({ chord }) => move(chord, true),
    pick: () => judge('picked'),
    reject: () => judge('rejected'),
    unreview: () => judge('unreviewed'),
    rate: ({ chord }) => {
      for (const id of targets) {
        void actions.setRating(id, Number(chord));
      }
    },
    open: () => {
      if (focus !== null) {
        onOpen(focus);
      }
    },
    edit: () => {
      if (focus !== null) {
        onEdit(focus);
      }
    },
    hideGroup: onToggleHidden,
    selectAll: () => setSelection(selectAll(order)),
    clear: () => setSelection(EMPTY_SELECTION),
  });
}
