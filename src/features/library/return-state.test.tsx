import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderApp } from '../../test/render-app';

function grid(label: string): HTMLElement {
  return screen.getByLabelText(label);
}

function photo(label: string, name: string): HTMLElement {
  return within(grid(label)).getByRole('button', { name: new RegExp(`^${name}\\.`, 'u') });
}

describe('returning to the library', () => {
  it('restores each list’s selection after visiting another list', async () => {
    const { user } = await renderApp();
    await user.click(photo('すべての写真の写真', 'DSC01004'));

    const sidebar = screen.getByRole('navigation', { name: 'ライブラリ' });
    await user.click(within(sidebar).getByRole('button', { name: /^マーケット広場/u }));
    await screen.findByLabelText('マーケット広場の写真');
    await user.click(within(sidebar).getByRole('button', { name: /^すべての写真/u }));

    await screen.findByLabelText('すべての写真の写真');
    expect(photo('すべての写真の写真', 'DSC01004')).toHaveAttribute('aria-pressed', 'true');
  });

  it('puts keyboard focus back on the photo that was opened', async () => {
    const { user } = await renderApp();
    await user.click(photo('すべての写真の写真', 'DSC01004'));
    await user.keyboard('e');
    await screen.findByRole('slider', { name: '傾き補正' });
    await user.keyboard('{Escape}');

    const opened = await screen.findByRole('button', { name: /^DSC01004\./u });
    expect(opened).toHaveFocus();
  });
});

describe('focus restoration', () => {
  it('leaves focus alone once the user picked another control while photos load', async () => {
    const { user } = await renderApp({ listPhotosMs: 300 });
    await user.click(photo('すべての写真の写真', 'DSC01004'));
    await user.keyboard('e');
    await screen.findByRole('slider', { name: '傾き補正' });

    await user.keyboard('{Escape}');
    const size = await screen.findByRole('button', { name: 'サムネイル大' });
    size.focus();
    await screen.findByRole('button', { name: /^DSC01004\./u }, { timeout: 2000 });

    expect(size).toHaveFocus();
  });
});
