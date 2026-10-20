import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { photoId } from '../../lib/ids';
import { renderApp } from '../../test/render-app';
import type { RenderedApp } from '../../test/render-app';

/** Opens the editor on the photo named `DSC0<1000 + id>`, the fake library's naming. */
async function editPhoto(id: number): Promise<RenderedApp & { straighten: HTMLElement }> {
  const app = await renderApp();
  const grid = screen.getByLabelText('すべての写真の写真');
  await app.user.click(
    within(grid).getByRole('button', { name: new RegExp(`^DSC0${1000 + id}\\.`, 'u') }),
  );
  await app.user.keyboard('{Enter}e');
  const straighten = await screen.findByRole('slider', { name: '傾き補正' });
  return { ...app, straighten };
}

describe('auto straighten', () => {
  it('applies the suggested angle as one undoable step', async () => {
    const { backend, user, straighten } = await editPhoto(1);
    const suggestion = await backend.invoke('suggest_straighten', { photoId: photoId(1) });
    expect(suggestion).not.toBeNull();
    expect(straighten).toHaveAttribute('aria-valuenow', '0');

    await user.click(screen.getByRole('button', { name: '自動' }));
    await expect.poll(() => straighten.getAttribute('aria-valuenow')).toBe(String(suggestion));

    await user.click(screen.getByRole('button', { name: '取り消す' }));
    expect(straighten).toHaveAttribute('aria-valuenow', '0');
  });

  it('says so when the photo has no line to level by', async () => {
    const { backend, user, straighten } = await editPhoto(3);
    await expect(backend.invoke('suggest_straighten', { photoId: photoId(3) })).resolves.toBeNull();

    await user.keyboard('l');
    const notice = await screen.findByText('水平を検出できませんでした');
    expect(notice).toBeVisible();
    expect(straighten).toHaveAttribute('aria-valuenow', '0');
  });
});
