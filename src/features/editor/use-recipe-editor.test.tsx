import { setTimeout as sleep } from 'node:timers/promises';

import { act, renderHook, waitFor } from '@testing-library/react';
import type { RenderHookResult } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { Backend } from '../../api/backend';
import { createFakeBackend } from '../../api/fake/fake-backend';
import { BackendProvider } from '../../app/backend-context';
import type { EditRecipe } from '../../bindings/EditRecipe';
import { DEFAULT_RECIPE } from '../../lib/recipe';
import { useRecipeEditor } from './use-recipe-editor';
import type { RecipeEditor } from './use-recipe-editor';

function withExposure(exposure: number): EditRecipe {
  return { ...DEFAULT_RECIPE, adjustments: { ...DEFAULT_RECIPE.adjustments, exposure } };
}

interface Harness {
  hook: RenderHookResult<RecipeEditor, unknown>;
  stored: () => Promise<EditRecipe>;
  savesStarted: () => number;
  /** Lets every `save_recipe` held so far reach the backend. */
  release: () => void;
}

/** The editor hook for one photo, on a fake backend whose saves wait until released. */
async function editPhoto(): Promise<Harness> {
  const backend: Backend = createFakeBackend({ importBatchMs: 1, importBatchSize: 500 });
  const photoId = await waitFor(async () => {
    const photos = await backend.invoke('list_photos', { filter: {} });
    const [first] = photos;
    if (first === undefined) {
      throw new Error('the library has not imported yet');
    }
    return first.id;
  });
  const original = backend.invoke.bind(backend);
  const held: (() => void)[] = [];
  const invoke = vi.spyOn(backend, 'invoke').mockImplementation(async (command, ...args) => {
    if (command === 'save_recipe') {
      const gate = Promise.withResolvers<null>();
      held.push(() => {
        gate.resolve(null);
      });
      await gate.promise;
    }
    return original(command, ...args);
  });
  const wrapper = ({ children }: { children: ReactNode }): React.JSX.Element => (
    <BackendProvider backend={backend}>{children}</BackendProvider>
  );
  const hook = renderHook(() => useRecipeEditor(photoId), { wrapper });
  await waitFor(() => {
    expect(hook.result.current.saveState).toBe('saved');
  });
  return {
    hook,
    stored: () => original('get_recipe', { photoId }),
    savesStarted: () => invoke.mock.calls.filter(([command]) => command === 'save_recipe').length,
    release: () => {
      for (const resolve of held.splice(0)) {
        resolve();
      }
    },
  };
}

describe('recipe autosave', () => {
  it('keeps an undo made while a save is in flight, even after leaving the editor', async () => {
    const { hook, stored, savesStarted, release } = await editPhoto();
    act(() => {
      hook.result.current.apply(withExposure(1));
    });
    await waitFor(() => {
      expect(savesStarted()).toBe(1);
    });
    act(() => {
      hook.result.current.undo();
    });
    hook.unmount();

    release();
    await waitFor(async () => {
      await expect(stored()).resolves.toStrictEqual(withExposure(1));
    });
    await waitFor(async () => {
      release();
      await expect(stored()).resolves.toStrictEqual(DEFAULT_RECIPE);
    });
  });

  it('starts the next save only after the one in flight finishes', async () => {
    const { hook, stored, savesStarted, release } = await editPhoto();
    act(() => {
      hook.result.current.apply(withExposure(1));
    });
    await waitFor(() => {
      expect(savesStarted()).toBe(1);
    });
    act(() => {
      hook.result.current.apply(withExposure(2));
    });
    await act(async () => {
      await sleep(600);
    });
    expect(savesStarted()).toBe(1);

    await waitFor(async () => {
      release();
      await expect(stored()).resolves.toStrictEqual(withExposure(2));
    });
    await waitFor(() => {
      expect(hook.result.current.saveState).toBe('saved');
    });
  });
});
