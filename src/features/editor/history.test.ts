import { describe, expect, it } from 'vitest';

import type { EditRecipe } from '../../bindings/EditRecipe';
import { DEFAULT_RECIPE } from '../../lib/recipe';
import { historyReducer, initialHistory } from './history';
import type { History, HistoryAction } from './history';

function withExposure(exposure: number): EditRecipe {
  return { ...DEFAULT_RECIPE, adjustments: { ...DEFAULT_RECIPE.adjustments, exposure } };
}

function run(...actions: HistoryAction[]): History {
  return actions.reduce(
    (history, action) => historyReducer(history, action),
    initialHistory(DEFAULT_RECIPE),
  );
}

describe('edit history', () => {
  it('records a whole slider drag as one undo step', () => {
    const dragged = run(
      { type: 'preview', recipe: withExposure(0.1) },
      { type: 'preview', recipe: withExposure(0.4) },
      { type: 'preview', recipe: withExposure(0.7) },
      { type: 'commit' },
    );
    expect(dragged.present).toStrictEqual(withExposure(0.7));
    expect(historyReducer(dragged, { type: 'undo' }).present).toStrictEqual(DEFAULT_RECIPE);
  });

  it('undoes and redoes discrete changes in order', () => {
    const edited = run(
      { type: 'apply', recipe: withExposure(1) },
      { type: 'apply', recipe: withExposure(2) },
      { type: 'undo' },
    );
    expect(edited.present).toStrictEqual(withExposure(1));
    expect(historyReducer(edited, { type: 'redo' }).present).toStrictEqual(withExposure(2));
  });

  it('drops the redo branch after a new change', () => {
    const branched = run(
      { type: 'apply', recipe: withExposure(1) },
      { type: 'undo' },
      { type: 'apply', recipe: withExposure(-1) },
      { type: 'redo' },
    );
    expect(branched.present).toStrictEqual(withExposure(-1));
    expect(branched.future).toStrictEqual([]);
  });

  it('commits an unfinished drag before undoing', () => {
    const undone = run({ type: 'preview', recipe: withExposure(0.5) }, { type: 'undo' });
    expect(undone.present).toStrictEqual(DEFAULT_RECIPE);
    expect(undone.future).toStrictEqual([withExposure(0.5)]);
  });

  it('records nothing when a change ends where it started', () => {
    const unchanged = run(
      { type: 'preview', recipe: withExposure(0.5) },
      { type: 'preview', recipe: DEFAULT_RECIPE },
      { type: 'commit' },
      { type: 'apply', recipe: DEFAULT_RECIPE },
    );
    expect(unchanged.past).toStrictEqual([]);
  });
});
