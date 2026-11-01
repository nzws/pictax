import { screen, waitFor, within } from '@testing-library/react';
import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import type { Backend } from '../../api/backend';
import { BackendError } from '../../api/backend-error';
import { DEFAULT_RECIPE } from '../../lib/recipe';
import {
  afterAutosave,
  draftCover,
  gateDraftSaves,
  openComposerWithPickedPhotos,
} from '../../test/composer-kit';
import { renderApp } from '../../test/render-app';

/** Fails every `get_recipe` and reports each `save_recipe` to the returned mock. */
function failRecipeReads(backend: Backend): Mock<() => void> {
  const original = backend.invoke.bind(backend);
  const saves = vi.fn<() => void>();
  vi.spyOn(backend, 'invoke').mockImplementation((command, ...args) => {
    if (command === 'get_recipe') {
      return Promise.reject(new BackendError('internal', '読み込めませんでした'));
    }
    if (command === 'save_recipe') {
      saves();
    }
    return original(command, ...args);
  });
  return saves;
}

function editFirstPhoto(app: Awaited<ReturnType<typeof renderApp>>): Promise<void> {
  return app.user.click(screen.getByRole('button', { name: '1枚目を編集' }));
}

describe('editing a draft photo', () => {
  it('starts an uncropped photo cropped to the post aspect and returns to the draft', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const coverPhoto = await draftCover(app.backend);

    await editFirstPhoto(app);

    const editor = await screen.findByRole('complementary', { name: '編集' });
    await waitFor(() => {
      expect(within(editor).getByRole('button', { name: '4:5（縦長）' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });
    await waitFor(async () => {
      await expect(
        app.backend.invoke('get_recipe', { photoId: coverPhoto }),
      ).resolves.toMatchObject({ aspect: { kind: 'fixed', aspect: 'portrait' } });
    });

    await app.user.click(screen.getByRole('button', { name: /^戻る/u }));
    await screen.findByRole('combobox', { name: 'キャプション' });
  });

  it('keeps a crop made at the original ratio', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const coverPhoto = await draftCover(app.backend);
    const framed = { ...DEFAULT_RECIPE, crop: { x: 0.1, y: 0.1, width: 0.6, height: 0.6 } };
    await app.backend.invoke('save_recipe', { photoId: coverPhoto, recipe: framed });

    await editFirstPhoto(app);
    await screen.findByText('保存済み');
    await afterAutosave();

    await expect(app.backend.invoke('get_recipe', { photoId: coverPhoto })).resolves.toStrictEqual(
      framed,
    );
  });

  it('never saves over a recipe it could not read', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const saves = failRecipeReads(app.backend);

    await editFirstPhoto(app);
    await screen.findByRole('complementary', { name: '編集' });
    await afterAutosave();

    expect(saves).not.toHaveBeenCalled();
  });

  it('saves the draft before opening the editor and shows it on return', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const held = Promise.withResolvers<null>();
    gateDraftSaves(app.backend, async () => {
      await held.promise;
    });
    await app.user.type(screen.getByRole('combobox', { name: 'キャプション' }), '朝の港');

    await editFirstPhoto(app);
    expect(screen.queryByRole('complementary', { name: '編集' })).toBeNull();
    held.resolve(null);

    await screen.findByRole('complementary', { name: '編集' });
    await app.user.click(screen.getByRole('button', { name: /^戻る/u }));
    const caption = await screen.findByRole('combobox', { name: 'キャプション' });
    expect(caption).toHaveValue('朝の港');
  });
});
