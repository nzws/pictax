import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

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

/** A gate that fails the first `count` saves with a disk error. */
function failFirst(count: number): () => Promise<void> {
  let failures = 0;
  return async () => {
    await Promise.resolve();
    failures += 1;
    if (failures <= count) {
      throw new BackendError('internal', 'ディスクに書き込めませんでした');
    }
  };
}

async function queuedCaption(backend: Backend): Promise<string | undefined> {
  const [job] = await backend.invoke('list_jobs');
  return job?.caption;
}

function counter(label: string): string {
  return screen.getByText(label).parentElement?.textContent ?? '';
}

describe('composer', () => {
  it('counts caption characters, hashtags and mentions as you type', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await app.user.type(
      screen.getByRole('combobox', { name: 'キャプション' }),
      '朝の港 #helsinki @friend',
    );
    expect(counter('文字')).toBe('文字21/ 2,200');
    expect(counter('ハッシュタグ')).toBe('ハッシュタグ1/ 30');
    expect(counter('メンション')).toBe('メンション1/ 20');
    expect(screen.getByRole('button', { name: '投稿キューへ' })).toBeEnabled();
  });

  it('blocks queueing while the caption breaks an Instagram limit', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const caption = screen.getByRole('combobox', { name: 'キャプション' });
    await app.user.click(caption);
    await app.user.paste(Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(' '));

    expect(counter('ハッシュタグ')).toBe('ハッシュタグ31/ 30');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'ハッシュタグが上限を超えています（31 / 30個）',
    );
    expect(screen.getByRole('button', { name: '投稿キューへ' })).toBeDisabled();

    await app.user.clear(caption);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '投稿キューへ' })).toBeEnabled();
  });

  it('locks while its job is active and unlocks when the job is cancelled', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await app.user.click(screen.getByRole('button', { name: '投稿キューへ' }));
    await screen.findByRole('button', { name: /^投稿キューを表示/u }, { timeout: 3000 });
    expect(screen.getByRole('combobox', { name: 'キャプション' })).toBeDisabled();

    const queue = screen.getByRole('region', { name: '投稿キュー' });
    await app.user.click(within(queue).getByRole('button', { name: '取り消す' }));

    const enqueue = await screen.findByRole('button', { name: '投稿キューへ' }, { timeout: 3000 });
    expect(enqueue).toBeEnabled();
    expect(screen.getByRole('combobox', { name: 'キャプション' })).toBeEnabled();
  });

  it('shows the picked photos in order with the first as the cover', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const order = screen.getByRole('list', { name: 'カルーセルの順番' });
    const items = within(order).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(/カバー/u);
    expect(items[1]).not.toHaveTextContent(/カバー/u);
  });

  it('queues the caption whose save was still in flight', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const held = Promise.withResolvers<null>();
    gateDraftSaves(app.backend, async () => {
      await held.promise;
    });
    await app.user.type(screen.getByRole('combobox', { name: 'キャプション' }), '朝の港');
    await afterAutosave();

    await app.user.click(screen.getByRole('button', { name: '投稿キューへ' }));
    held.resolve(null);

    await waitFor(async () => {
      await expect(queuedCaption(app.backend)).resolves.toBe('朝の港');
    });
  });

  it('keeps a caption whose save failed and sends it again before queueing', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    gateDraftSaves(app.backend, failFirst(1));
    await app.user.type(screen.getByRole('combobox', { name: 'キャプション' }), '朝の港');
    await afterAutosave();
    await screen.findByText(/ディスクに書き込めませんでした/u);

    await app.user.click(screen.getByRole('button', { name: '投稿キューへ' }));

    await waitFor(async () => {
      await expect(queuedCaption(app.backend)).resolves.toBe('朝の港');
    });
  });

  it('does not queue while the draft cannot be saved', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    gateDraftSaves(app.backend, failFirst(Number.POSITIVE_INFINITY));
    await app.user.type(screen.getByRole('combobox', { name: 'キャプション' }), '朝の港');

    await app.user.click(screen.getByRole('button', { name: '投稿キューへ' }));

    await screen.findByText('下書きの保存に失敗したため、投稿キューへの追加を中止しました');
    await expect(app.backend.invoke('list_jobs')).resolves.toStrictEqual([]);
  });

  it('asks for a title instead of saving an empty one', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const [before] = await app.backend.invoke('list_drafts');

    await app.user.clear(screen.getByRole('textbox', { name: '下書きのタイトル' }));
    await afterAutosave();

    expect(screen.getByRole('alert')).toHaveTextContent('タイトルが未入力です');
    expect(screen.getByRole('button', { name: '投稿キューへ' })).toBeDisabled();
    const [draft] = await app.backend.invoke('list_drafts');
    expect(draft?.title).toBe(before?.title);
  });

  it('previews the post under the connected Instagram account', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const post = screen.getByRole('figure', { name: '投稿プレビュー' });
    expect(within(post).getAllByText('your.account')).toHaveLength(2);

    const settings = await app.backend.invoke('get_settings');
    await app.backend.invoke('update_settings', {
      settings: {
        ...settings,
        instagram: { appId: '1', configId: '2', redirectUri: 'https://localhost/callback' },
      },
    });
    await app.backend.invoke('set_secret', { kind: 'instagramClientSecret', value: 's' });
    const state = new URL(await app.backend.invoke('instagram_auth_url')).searchParams.get('state');
    await app.backend.invoke('instagram_complete_auth', {
      redirectedUrl: `https://localhost/callback?code=c&state=${state}`,
    });
    await app.user.click(screen.getByRole('button', { name: '設定' }));
    await app.user.click(await screen.findByRole('button', { name: 'キャンセル' }));

    await waitFor(() => {
      expect(within(post).getAllByText('pictax.demo')).toHaveLength(2);
    });
  });

  it('previews each photo with its saved edit, cropped to the draft aspect', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const post = screen.getByRole('figure', { name: '投稿プレビュー' });
    const cover = async (): Promise<string | null> => {
      const image = await within(post).findByRole('img', { name: '1枚目' });
      return image.getAttribute('src');
    };
    const coverPhoto = await draftCover(app.backend);
    await waitFor(async () => {
      await expect(cover()).resolves.toBe(
        app.backend.fileUrl(
          await app.backend.invoke('get_render_preview', {
            photoId: coverPhoto,
            aspect: 'portrait',
          }),
        ),
      );
    });

    await app.backend.invoke('save_recipe', {
      photoId: coverPhoto,
      recipe: { ...DEFAULT_RECIPE, adjustments: { ...DEFAULT_RECIPE.adjustments, exposure: 1 } },
    });
    const edited = app.backend.fileUrl(
      await app.backend.invoke('get_render_preview', { photoId: coverPhoto, aspect: 'portrait' }),
    );
    await waitFor(async () => {
      await expect(cover()).resolves.toBe(edited);
    });

    await app.user.click(screen.getByRole('button', { name: '1:1（正方形）' }));
    const square = app.backend.fileUrl(
      await app.backend.invoke('get_render_preview', { photoId: coverPhoto, aspect: 'square' }),
    );
    expect(square).not.toBe(edited);
    await waitFor(async () => {
      await expect(cover()).resolves.toBe(square);
    });
  });
});
