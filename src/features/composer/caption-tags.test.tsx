import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { openComposerWithPickedPhotos } from '../../test/composer-kit';
import type { RenderedApp } from '../../test/render-app';
import { renderApp } from '../../test/render-app';

/** An earlier draft whose caption holds the tags to suggest. */
async function appWithEarlierCaption(caption: string): Promise<RenderedApp> {
  const app = await renderApp();
  const earlier = await app.backend.invoke('create_draft', {
    title: '前の投稿',
    aspect: 'portrait',
    photoIds: [],
  });
  await app.backend.invoke('update_draft', { draftId: earlier.id, patch: { caption } });
  await openComposerWithPickedPhotos(app);
  return app;
}

function captionBox(): HTMLTextAreaElement {
  const box = screen.getByRole('combobox', { name: 'キャプション' });
  if (!(box instanceof HTMLTextAreaElement)) {
    throw new TypeError('the caption is not a textarea');
  }
  return box;
}

describe('caption tag suggestions', () => {
  it('offers earlier hashtags as one is typed and inserts the one picked with Enter', async () => {
    const app = await appWithEarlierCaption('朝の港 #helsinki #harbour #sauna @aalto.cafe');
    const caption = captionBox();
    await app.user.type(caption, '朝 #h');

    const options = screen.getAllByRole('option').map((option) => option.textContent);
    expect(options).toStrictEqual(['#helsinki1回', '#harbour1回']);

    await app.user.keyboard('{ArrowDown}{Enter}');
    expect(caption).toHaveValue('朝 #harbour ');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await app.user.keyboard('x');
    expect(caption).toHaveValue('朝 #harbour x');
  });

  it('offers mentions after @ and inserts the one clicked', async () => {
    const app = await appWithEarlierCaption('#helsinki @aalto.cafe');
    const caption = captionBox();
    await app.user.type(caption, '@aa');
    await app.user.click(screen.getByRole('option', { name: /@aalto\.cafe/u }));
    await waitFor(() => {
      expect(caption).toHaveValue('@aalto.cafe ');
    });
  });

  it('closes on Escape and leaves Enter to the textarea', async () => {
    const app = await appWithEarlierCaption('#helsinki');
    const caption = captionBox();
    await app.user.type(caption, '#hel');
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await app.user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await app.user.keyboard('{Enter}');
    expect(caption).toHaveValue('#hel\n');
  });

  it('leaves the Enter that ends a WebKit IME composition to the IME', async () => {
    const app = await appWithEarlierCaption('#ねこ写真');
    const caption = captionBox();
    await app.user.type(caption, '#ねこ');
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    // WebKit sends the confirming Enter after compositionend, flagged only by keyCode 229.
    fireEvent.keyDown(caption, { key: 'Enter', keyCode: 229 });
    expect(caption).toHaveValue('#ねこ');
  });

  it('counts a queued post and the draft it came from once', async () => {
    const app = await renderApp();
    const earlier = await app.backend.invoke('create_draft', {
      title: '前の投稿',
      aspect: 'portrait',
      photoIds: [],
    });
    await app.backend.invoke('update_draft', {
      draftId: earlier.id,
      patch: { caption: '#helsinki' },
    });
    await openComposerWithPickedPhotos(app);
    await app.user.type(captionBox(), '#helsinki ');
    await app.user.click(screen.getByRole('button', { name: '投稿キューへ' }));
    await waitFor(async () => {
      await expect(app.backend.invoke('list_jobs')).resolves.toHaveLength(1);
    });

    await app.user.click(screen.getByRole('button', { name: 'ライブラリ' }));
    await app.user.click(screen.getByRole('button', { name: '採用写真で下書きを作成' }));
    await app.user.type(await screen.findByRole('combobox', { name: 'キャプション' }), '#hel');
    expect(screen.getByRole('option', { name: /#helsinki/u })).toHaveTextContent('2回');
  });
});
