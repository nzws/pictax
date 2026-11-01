import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { openComposerWithPickedPhotos } from '../../test/composer-kit';
import type { RenderedApp } from '../../test/render-app';
import { renderApp } from '../../test/render-app';

const LINK = 'https://www.instagram.com/explore/locations/213385402/cafe-aalto/';

async function addLocation(app: RenderedApp, link: string, name = ''): Promise<void> {
  await app.user.click(screen.getByRole('button', { name: '追加' }));
  const form = screen.getByRole('form', { name: '場所の追加' });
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
      expect(select).toHaveDisplayValue('cafe aalto');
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
      expect(screen.getByRole('combobox', { name: '場所' })).toHaveDisplayValue('Café Aalto');
    });
  });

  it('refuses a link that is not an Instagram location', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await app.user.click(screen.getByRole('button', { name: '追加' }));
    const form = screen.getByRole('form', { name: '場所の追加' });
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
    await app.user.click(screen.getByRole('button', { name: '追加' }));
    const form = screen.getByRole('form', { name: '場所の追加' });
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
      expect(select).toHaveDisplayValue('cafe aalto');
    });

    await app.user.click(screen.getByRole('button', { name: 'この場所を履歴から削除' }));
    await app.user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: '削除' }),
    );

    await waitFor(() => {
      expect(select).toHaveDisplayValue('なし');
    });
    expect(within(select).queryByRole('option', { name: 'cafe aalto' })).not.toBeInTheDocument();
    await expect(app.backend.invoke('list_locations')).resolves.toStrictEqual([]);
  });
});
