import type { EditRecipe } from '../../bindings/EditRecipe';
import { sameRecipe } from '../../lib/recipe';

const LIMIT = 100;

/**
 * Undo history of a recipe. A slider drag previews many recipes but records one step:
 * `pending` holds the recipe from before the drag until it is committed.
 */
export interface History {
  past: readonly EditRecipe[];
  present: EditRecipe;
  future: readonly EditRecipe[];
  pending: EditRecipe | null;
}

export type HistoryAction =
  | { type: 'load'; recipe: EditRecipe }
  | { type: 'preview'; recipe: EditRecipe }
  | { type: 'commit' }
  | { type: 'apply'; recipe: EditRecipe }
  | { type: 'undo' }
  | { type: 'redo' };

export function initialHistory(recipe: EditRecipe): History {
  return { past: [], present: recipe, future: [], pending: null };
}

function settle(history: History): History {
  const { pending } = history;
  if (pending === null) {
    return history;
  }
  if (sameRecipe(pending, history.present)) {
    return { ...history, pending: null };
  }
  return {
    past: [...history.past, pending].slice(-LIMIT),
    present: history.present,
    future: [],
    pending: null,
  };
}

export function historyReducer(history: History, action: HistoryAction): History {
  switch (action.type) {
    case 'load': {
      return initialHistory(action.recipe);
    }
    case 'preview': {
      return {
        ...history,
        pending: history.pending ?? history.present,
        present: action.recipe,
      };
    }
    case 'commit': {
      return settle(history);
    }
    case 'apply': {
      const settled = settle(history);
      if (sameRecipe(settled.present, action.recipe)) {
        return settled;
      }
      return {
        past: [...settled.past, settled.present].slice(-LIMIT),
        present: action.recipe,
        future: [],
        pending: null,
      };
    }
    case 'undo': {
      const settled = settle(history);
      const previous = settled.past.at(-1);
      if (previous === undefined) {
        return settled;
      }
      return {
        past: settled.past.slice(0, -1),
        present: previous,
        future: [settled.present, ...settled.future],
        pending: null,
      };
    }
    case 'redo': {
      const settled = settle(history);
      const [next, ...rest] = settled.future;
      if (next === undefined) {
        return settled;
      }
      return {
        past: [...settled.past, settled.present],
        present: next,
        future: rest,
        pending: null,
      };
    }
    default: {
      return history;
    }
  }
}
