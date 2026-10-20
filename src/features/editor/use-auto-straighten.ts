import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { attempt, useBackend } from '../../app/backend-context';
import type { PhotoId } from '../../bindings/PhotoId';
import type { RecipeEditor } from './use-recipe-editor';

/** How long the grid stays up after a levelling, so the result can be checked against it. */
const SHOW_GRID_MS = 1200;

export interface AutoStraighten {
  /** A suggestion is being computed; the rest of the editor stays usable. */
  busy: boolean;
  /** The photo was just levelled. */
  levelled: boolean;
  run: () => void;
}

/**
 * Asks the backend for the straighten angle that levels the photo and applies it as one undo
 * step. If the angle or quarter turns changed while the estimate ran (a manual edit, reset or
 * undo), the answer is dropped so it never overrides the user's newer choice; other edits made
 * meanwhile are kept.
 */
export function useAutoStraighten(photoId: PhotoId, editor: RecipeEditor): AutoStraighten {
  const backend = useBackend();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  /** Levellings so far, and the last one whose grid has been hidden again. */
  const [levellings, setLevellings] = useState(0);
  const [hidden, setHidden] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      setHidden(levellings);
    }, SHOW_GRID_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [levellings]);

  const level = async (): Promise<void> => {
    const { straightenDeg: startDeg, quarterTurns: startTurns } = editor.recipe;
    running.current = true;
    setBusy(true);
    const degrees = await attempt(backend.invoke('suggest_straighten', { photoId }));
    running.current = false;
    setBusy(false);
    if (degrees === null) {
      toast('水平を検出できませんでした');
    } else if (degrees !== undefined) {
      const straightenDeg = Number(degrees.toFixed(1));
      editor.apply((recipe) =>
        recipe.straightenDeg === startDeg && recipe.quarterTurns === startTurns
          ? { ...recipe, straightenDeg }
          : recipe,
      );
      setLevellings((count) => count + 1);
    }
  };

  return {
    busy,
    levelled: levellings > hidden,
    run: () => {
      if (!running.current) {
        void level();
      }
    },
  };
}
