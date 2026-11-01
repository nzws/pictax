import { useEffect, useReducer, useRef, useState } from 'react';

import { attempt, useBackend } from '../../app/backend-context';
import type { EditRecipe } from '../../bindings/EditRecipe';
import type { PhotoId } from '../../bindings/PhotoId';
import { DEFAULT_RECIPE, sameRecipe } from '../../lib/recipe';
import { historyReducer, initialHistory } from './history';
import type { History, RecipeChange } from './history';
import { LatestSaver } from './latest-saver';

const SAVE_DELAY_MS = 400;

export type SaveState = 'loading' | 'saved' | 'saving';

export interface RecipeEditor {
  history: History;
  recipe: EditRecipe;
  saveState: SaveState;
  /** Live change during a drag; recorded as one step on `commit`. */
  preview: (recipe: EditRecipe) => void;
  commit: () => void;
  /** A discrete change, recorded immediately. */
  apply: (recipe: RecipeChange) => void;
  undo: () => void;
  redo: () => void;
}

function saveStateOf(saved: EditRecipe | null, present: EditRecipe): SaveState {
  if (saved === null) {
    return 'loading';
  }
  return sameRecipe(saved, present) ? 'saved' : 'saving';
}

/**
 * Loads a photo's recipe, tracks undo history and autosaves after a short pause. Mount it per
 * photo (key by photo id) so history never leaks between photos; unmounting saves the latest
 * recipe at once, after any save still in flight.
 */
export function useRecipeEditor(photoId: PhotoId): RecipeEditor {
  const backend = useBackend();
  const [history, dispatch] = useReducer(historyReducer, DEFAULT_RECIPE, initialHistory);
  const [saved, setSaved] = useState<EditRecipe | null>(null);
  const saver = useRef<LatestSaver<EditRecipe> | null>(null);
  const latest = useRef<EditRecipe | null>(null);
  const { present } = history;

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      const recipe = await attempt(backend.invoke('get_recipe', { photoId }));
      // Without the stored recipe there is nothing safe to save over: stay loading.
      if (!cancelled && recipe !== undefined) {
        saver.current = new LatestSaver({
          initial: recipe,
          write: async (next) =>
            (await attempt(backend.invoke('save_recipe', { photoId, recipe: next }))) !== undefined,
          same: sameRecipe,
          onAcknowledged: setSaved,
        });
        dispatch({ type: 'load', recipe });
        setSaved(recipe);
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (latest.current !== null) {
        saver.current?.want(latest.current);
      }
      saver.current = null;
      latest.current = null;
    };
  }, [backend, photoId]);

  useEffect(() => {
    latest.current = present;
    const timer = setTimeout(() => {
      saver.current?.want(present);
    }, SAVE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [present]);

  return {
    history,
    recipe: present,
    saveState: saveStateOf(saved, present),
    preview: (recipe) => {
      dispatch({ type: 'preview', recipe });
    },
    commit: () => {
      dispatch({ type: 'commit' });
    },
    apply: (recipe) => {
      dispatch({ type: 'apply', recipe });
    },
    undo: () => {
      dispatch({ type: 'undo' });
    },
    redo: () => {
      dispatch({ type: 'redo' });
    },
  };
}
