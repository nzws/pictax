import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { openComposerWithPickedPhotos } from '../../test/composer-kit';
import { firstOf } from '../../test/first-of';
import { renderApp } from '../../test/render-app';
import type { RenderedApp } from '../../test/render-app';

function groupsSection(): HTMLElement {
  return screen.getByRole('region', { name: /^グループ/u });
}

async function hideFirstGroup({ user }: RenderedApp): Promise<string> {
  const [group] = await screen.findAllByRole('heading', { level: 3 });
  const name = group?.textContent ?? '';
  await user.click(firstOf(screen.getAllByRole('button', { name: 'このグループを非表示' })));
  return name;
}

describe('sidebar archive', () => {
  it('folds a hidden group into the archive', async () => {
    const app = await renderApp();
    const name = await hideFirstGroup(app);

    await waitFor(() => {
      expect(
        within(groupsSection()).queryByRole('button', { name: (label) => label.startsWith(name) }),
      ).toBeNull();
    });
    const archive = within(groupsSection()).getByRole('button', { name: /^アーカイブ/u });
    expect(archive.getAttribute('aria-expanded')).toBe('false');

    await app.user.click(archive);

    expect(
      within(groupsSection()).getByRole('button', { name: (label) => label.startsWith(name) }),
    ).toBeInstanceOf(HTMLElement);
  });

  it('keeps the archive open while its group is the current list', async () => {
    const app = await renderApp();
    const group = firstOf(await app.backend.invoke('list_groups'));
    await app.user.click(
      within(groupsSection()).getByRole('button', {
        name: (label) => label.startsWith(group.name),
      }),
    );
    await app.backend.invoke('set_group_hidden', { groupId: group.id, hidden: true });
    await waitFor(() => {
      const archive = within(groupsSection()).getByRole('button', { name: /^アーカイブ/u });
      expect(archive.getAttribute('aria-expanded')).toBe('true');
    });
  });
});

describe('archive after queueing a post', () => {
  it('archives the group once a post from it is queued', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await app.user.click(screen.getByRole('button', { name: '投稿キューへ' }));
    await screen.findByText('投稿キューに追加しました');
    await app.user.click(screen.getByRole('button', { name: 'ライブラリ' }));

    await expect(
      within(groupsSection()).findByRole('button', { name: /^アーカイブ/u }),
    ).resolves.toBeInstanceOf(HTMLElement);
  });
});
