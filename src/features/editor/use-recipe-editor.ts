import { useEffect, useReducer, useRef, useState } from 'react';

import { attempt, useBackend } from '../../app/backend-context';
import type { EditRecipe } from '../../bindings/EditRecipe';
import type { PhotoId } from '../../bindings/PhotoId';
import { DEFAULT_RECIPE, sameRecipe } from '../../lib/recipe';
import { historyReducer, initialHistory } from './history';
import type { History } from './history';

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
  apply: (recipe: EditRecipe) => void;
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
 * photo (key by photo id) so history never leaks between photos; unmounting saves at once.
 */
export function useRecipeEditor(photoId: PhotoId): RecipeEditor {
  const backend = useBackend();
  const [history, dispatch] = useReducer(historyReducer, DEFAULT_RECIPE, initialHistory);
  const [saved, setSaved] = useState<EditRecipe | null>(null);
  const unsaved = useRef<EditRecipe | null>(null);
  const { present } = history;

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      const recipe = (await attempt(backend.invoke('get_recipe', { photoId }))) ?? DEFAULT_RECIPE;
      if (!cancelled) {
        dispatch({ type: 'load', recipe });
        setSaved(recipe);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [backend, photoId]);

  useEffect(() => {
    const persist = async (): Promise<void> => {
      unsaved.current = null;
      const result = await attempt(backend.invoke('save_recipe', { photoId, recipe: present }));
      if (result !== undefined) {
        setSaved(present);
      }
    };
    const dirty = saved !== null && !sameRecipe(saved, present);
    unsaved.current = dirty ? present : null;
    const timer = dirty
      ? setTimeout(() => {
          void persist();
        }, SAVE_DELAY_MS)
      : null;
    return () => {
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [backend, photoId, saved, present]);

  useEffect(
    () => () => {
      const recipe = unsaved.current;
      if (recipe !== null) {
        void attempt(backend.invoke('save_recipe', { photoId, recipe }));
      }
    },
    [backend, photoId],
  );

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
