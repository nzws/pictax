import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { openComposerWithPickedPhotos } from '../../test/composer-kit';
import { renderApp } from '../../test/render-app';
import type { RenderedApp } from '../../test/render-app';

async function openScope({ user }: RenderedApp, name: RegExp, grid: string): Promise<HTMLElement> {
  await user.click(screen.getByRole('button', { name }));
  return screen.findByLabelText(grid);
}

function firstHideButton(grid: HTMLElement): HTMLElement {
  const [button] = within(grid).getAllByRole('button', { name: 'このグループを非表示' });
  if (button === undefined) {
    throw new Error('no group to hide');
  }
  return button;
}

function photo(grid: HTMLElement, name: string): HTMLElement | null {
  return within(grid).queryByRole('button', { name: new RegExp(`^${name}\\.`, 'u') });
}

describe('unhandled photos', () => {
  it('drops a hidden group and brings it back once shown again', async () => {
    const app = await renderApp();
    let grid = await openScope(app, /^未対応/u, '未対応の写真');
    await waitFor(() => {
      expect(photo(grid, 'DSC01001')).not.toBeNull();
    });

    await app.user.click(firstHideButton(grid));
    await waitFor(() => {
      expect(photo(grid, 'DSC01001')).toBeNull();
    });

    grid = await openScope(app, /^すべての写真/u, 'すべての写真の写真');
    await app.user.click(await within(grid).findByRole('button', { name: 'このグループを再表示' }));
    grid = await openScope(app, /^未対応/u, '未対応の写真');
    await waitFor(() => {
      expect(photo(grid, 'DSC01001')).not.toBeNull();
    });
  });

  it('drops a group once a post from it is queued', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await app.user.click(screen.getByRole('button', { name: '投稿キューへ' }));
    await screen.findByText('投稿キューに追加しました');
    await app.user.click(screen.getByRole('button', { name: 'ライブラリ' }));

    const grid = await openScope(app, /^未対応/u, '未対応の写真');

    await waitFor(() => {
      expect(photo(grid, 'DSC01009')).not.toBeNull();
    });
    expect(photo(grid, 'DSC01001')).toBeNull();
  });
});
