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

describe('hide a day that holds a photo moved into another day’s group', () => {
  it('hides the group the photo moved into', async () => {
    const { backend, user } = await renderApp();
    const shotDays = await backend.invoke('list_days');
    const first = firstOf(shotDays);
    const second = firstOf(shotDays.slice(1));
    const days = screen.getByRole('region', { name: '撮影日' });
    const groups = await backend.invoke('list_groups');
    const target = firstOf(groups.filter((group) => group.day === second.day));
    const moved = firstOf(await backend.invoke('list_photos', { filter: { day: first.day } }));
    await backend.invoke('move_photos', { photoIds: [moved.id], target: target.id });

    await user.click(firstOf(within(days).getAllByRole('button')));
    await user.click(await screen.findByRole('button', { name: '未対応をすべて非表示' }));

    await waitFor(async () => {
      const after = await backend.invoke('list_groups');
      expect(after.find((group) => group.id === target.id)?.hidden).toBe(true);
    });
  });
});
