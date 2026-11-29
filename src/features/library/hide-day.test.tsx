import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { firstOf } from '../../test/first-of';
import { renderApp } from '../../test/render-app';

describe('hide a whole day', () => {
  it('hides every unhandled group of the day and archives the day', async () => {
    const { user } = await renderApp();
    const days = screen.getByRole('region', { name: '撮影日' });
    await user.click(firstOf(within(days).getAllByRole('button')));

    const hideAll = await screen.findByRole('button', { name: '未対応をすべて非表示' });
    await user.click(hideAll);

    await expect(screen.findByText(/グループを非表示にしました$/u)).resolves.toBeInstanceOf(
      HTMLElement,
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '未対応をすべて非表示' })).toHaveProperty(
        'disabled',
        true,
      );
    });
    expect(
      within(days)
        .getByRole('button', { name: /^アーカイブ/u })
        .getAttribute('aria-expanded'),
    ).toBe('true');
  });
});
