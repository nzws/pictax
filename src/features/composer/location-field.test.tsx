import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { openComposerWithPickedPhotos } from '../../test/composer-kit';
import type { RenderedApp } from '../../test/render-app';
import { renderApp } from '../../test/render-app';

const LINK = 'https://www.instagram.com/explore/locations/213385402/cafe-aalto/';

async function openAddForm(app: RenderedApp): Promise<HTMLElement> {
  await app.user.click(screen.getByRole('combobox', { name: '場所' }));
  await app.user.click(await screen.findByRole('option', { name: 'リンクから追加' }));
  return screen.findByRole('form', { name: '場所の追加' });
}

async function addLocation(app: RenderedApp, link: string, name = ''): Promise<void> {
  const form = await openAddForm(app);
  await app.user.click(
    within(form).getByRole('textbox', { name: 'Instagram の場所ページのリンク' }),
  );
  await app.user.paste(link);
  if (name !== '') {
    await app.user.type(within(form).getByRole('textbox', { name: '名前' }), name);
  }
  await app.user.click(within(form).getByRole('button', { name: '追加' }));
}

describe('post location', () => {
  it('adds a place from its link, names it from the link and queues it with the post', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await addLocation(app, LINK);

    const select = screen.getByRole('combobox', { name: '場所' });
    await waitFor(() => {
      expect(select).toHaveValue('cafe aalto');
    });
    expect(screen.getByRole('figure', { name: '投稿プレビュー' })).toHaveTextContent('cafe aalto');

    await app.user.click(screen.getByRole('button', { name: '投稿キューへ' }));
    await waitFor(async () => {
      const [job] = await app.backend.invoke('list_jobs');
      expect(job?.locationName).toBe('cafe aalto');
    });
  });

  it('keeps a typed name over the one in the link', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await addLocation(app, LINK, 'Café Aalto');
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: '場所' })).toHaveValue('Café Aalto');
    });
  });

  it('refuses a link that is not an Instagram location', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const form = await openAddForm(app);
    await app.user.click(
      within(form).getByRole('textbox', { name: 'Instagram の場所ページのリンク' }),
    );
    await app.user.paste('https://www.instagram.com/p/DAbCdEfGhIj/');

    expect(within(form).getByRole('alert')).toHaveTextContent(
      'Instagram の場所のリンクではありません',
    );
    expect(within(form).getByRole('button', { name: '追加' })).toBeDisabled();
  });

  it('asks for a name when the link has none', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const form = await openAddForm(app);
    await app.user.click(
      within(form).getByRole('textbox', { name: 'Instagram の場所ページのリンク' }),
    );
    await app.user.paste('213385402');

    expect(within(form).getByRole('alert')).toHaveTextContent('名前を入力してください');
    expect(within(form).getByRole('button', { name: '追加' })).toBeDisabled();
    await app.user.type(within(form).getByRole('textbox', { name: '名前' }), 'Aalto');
    expect(within(form).getByRole('button', { name: '追加' })).toBeEnabled();
  });

  it('clears the place and offers it no more once deleted from the history', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await addLocation(app, LINK);
    const select = screen.getByRole('combobox', { name: '場所' });
    await waitFor(() => {
      expect(select).toHaveValue('cafe aalto');
    });

    await app.user.click(screen.getByRole('button', { name: 'この場所を履歴から削除' }));
    await app.user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: '削除' }),
    );

    await waitFor(() => {
      expect(select).toHaveValue('');
    });
    await app.user.click(select);
    await screen.findByRole('option', { name: 'リンクから追加' });
    expect(screen.queryByRole('option', { name: 'cafe aalto' })).not.toBeInTheDocument();
    await expect(app.backend.invoke('list_locations')).resolves.toStrictEqual([]);
  });

  it('searches Google for what was typed and asks for the link it found', async () => {
    const app = await renderApp();
    const opened = vi.spyOn(app.backend, 'openExternal').mockResolvedValue();
    await openComposerWithPickedPhotos(app);
    await app.user.type(screen.getByRole('combobox', { name: '場所' }), 'アアルト');
    await app.user.click(
      await screen.findByRole('option', { name: 'Google で「アアルト」を検索' }),
    );

    expect(opened).toHaveBeenCalledWith(
      `https://www.google.com/search?q=${encodeURIComponent('site:www.instagram.com/explore/locations アアルト').replaceAll('%20', '+')}`,
    );
    const form = await screen.findByRole('form', { name: '場所の追加' });
    await app.user.click(
      within(form).getByRole('textbox', { name: 'Instagram の場所ページのリンク' }),
    );
    await app.user.paste(LINK);
    await app.user.click(within(form).getByRole('button', { name: '追加' }));
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: '場所' })).toHaveValue('cafe aalto');
    });
  });

  it('finds a place in the history by part of its name and clears it', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await addLocation(app, LINK);
    await addLocation(app, 'https://www.instagram.com/explore/locations/1/helsinki-cathedral/');
    const input = screen.getByRole('combobox', { name: '場所' });
    await waitFor(() => {
      expect(input).toHaveValue('helsinki cathedral');
    });

    await app.user.clear(input);
    await app.user.type(input, 'AALTO');
    expect(screen.queryByRole('option', { name: 'helsinki cathedral' })).not.toBeInTheDocument();
    await app.user.click(await screen.findByRole('option', { name: 'cafe aalto' }));
    await waitFor(() => {
      expect(input).toHaveValue('cafe aalto');
    });

    await app.user.click(screen.getByRole('button', { name: '場所を外す' }));
    await waitFor(() => {
      expect(input).toHaveValue('');
    });
    const [draft] = await app.backend.invoke('list_drafts');
    expect(draft?.location).toBeNull();
  });

  it('puts the chosen name back when the list closes without a choice', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await addLocation(app, LINK);
    const input = screen.getByRole('combobox', { name: '場所' });
    await waitFor(() => {
      expect(input).toHaveValue('cafe aalto');
    });

    await app.user.type(input, ' xyz');
    await app.user.tab();
    expect(input).toHaveValue('cafe aalto');
  });

  it('keeps the chosen place when adding another is cancelled', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await addLocation(app, LINK);
    const input = screen.getByRole('combobox', { name: '場所' });
    await waitFor(() => {
      expect(input).toHaveValue('cafe aalto');
    });

    const form = await openAddForm(app);
    await app.user.click(within(form).getByRole('button', { name: 'キャンセル' }));
    await waitFor(() => {
      expect(screen.queryByRole('form', { name: '場所の追加' })).not.toBeInTheDocument();
    });
    expect(input).toHaveValue('cafe aalto');
  });
});
