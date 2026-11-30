import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Backend } from '../../api/backend';
import { renderApp } from '../../test/render-app';

async function hiddenGroups(backend: Backend): Promise<string[]> {
  const groups = await backend.invoke('list_groups');
  return groups.filter((group) => group.hidden).map((group) => group.name);
}

describe('hide shortcut', () => {
  it('toggles the focused photo’s group with H', async () => {
    const { backend, user } = await renderApp();
    await user.click(screen.getByRole('button', { name: /^DSC01001\./u }));

    await user.keyboard('h');
    await expect(screen.findByText('グループを非表示にしました')).resolves.toBeInstanceOf(
      HTMLElement,
    );
    await waitFor(async () => {
      await expect(hiddenGroups(backend)).resolves.toHaveLength(1);
    });
    await screen.findByRole('button', { name: 'このグループを再表示' });

    await user.keyboard('h');
    await waitFor(async () => {
      await expect(hiddenGroups(backend)).resolves.toHaveLength(0);
    });
  });

  it('hides the compared group with H', async () => {
    const { backend, user } = await renderApp();
    await user.click(screen.getByRole('button', { name: /^DSC01001\./u }));
    await user.keyboard('{Enter}');
    await screen.findByRole('button', { name: /^ライブラリ/u });

    await user.keyboard('h');

    await waitFor(async () => {
      await expect(hiddenGroups(backend)).resolves.toHaveLength(1);
    });
  });
});
