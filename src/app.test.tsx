import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderApp } from './test/render-app';

describe('app', () => {
  it('shows the imported library grouped by scene', async () => {
    await renderApp();
    const library = screen.getByRole('navigation', { name: 'ライブラリ' });
    expect(within(library).getByRole('button', { name: /Finland 2026/u })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'ヘルシンキ大聖堂' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /投稿キュー/u })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });
});
