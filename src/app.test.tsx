import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderApp } from './test/render-app';

describe('app', () => {
  it('shows the imported library grouped by scene', async () => {
    await renderApp();
    const library = screen.getByRole('navigation', { name: 'ライブラリ' });
    // Folder and group lists refresh a beat after the photos arrive.
    await within(library).findByRole('button', { name: /Finland 2026/u });
    await screen.findByRole('heading', { name: 'ヘルシンキ大聖堂' });
    expect(within(library).getByRole('button', { name: /ヘルシンキ大聖堂/u })).toBeVisible();
    expect(screen.getByRole('button', { name: /投稿キュー/u })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });
});
