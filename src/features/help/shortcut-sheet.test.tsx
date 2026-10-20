import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SCREEN_IDS, SHORTCUTS, chordLabel } from '../../app/shortcuts';
import { renderApp } from '../../test/render-app';
import { respondingChords } from '../../test/responding-chords';

describe('shortcut sheet', () => {
  it('opens with ? and lists exactly the keys each screen responds to', async () => {
    // Probed before the app mounts, so its own screen shortcuts cannot take the keys first.
    const responding = new Map(
      SCREEN_IDS.map((screenId) => [
        screenId,
        [...respondingChords(screenId)].map((chord) => chordLabel(chord)).toSorted(),
      ]),
    );
    const { user } = await renderApp();

    await user.keyboard('?');

    const sheet = await screen.findByRole('dialog', { name: 'キーボードショートカット' });
    for (const screenId of SCREEN_IDS) {
      const section = within(sheet).getByRole('region', { name: SHORTCUTS[screenId].title });
      const listed = [...section.querySelectorAll('kbd')].map((kbd) => kbd.textContent);
      expect(listed.toSorted()).toStrictEqual(responding.get(screenId));
    }
  });

  it('marks the screen that is showing', async () => {
    const { user } = await renderApp();

    await user.keyboard('?');

    const sheet = await screen.findByRole('dialog', { name: 'キーボードショートカット' });
    expect(within(sheet).getByRole('region', { name: 'ライブラリ' })).toHaveTextContent('表示中');
    expect(within(sheet).getByRole('region', { name: '比較' })).not.toHaveTextContent('表示中');
  });

  it('opens from the help button in the title bar', async () => {
    const { user } = await renderApp();

    await user.click(screen.getByRole('button', { name: 'ヘルプ' }));
    await user.click(await screen.findByRole('menuitem', { name: /キーボードショートカット/u }));

    const sheet = await screen.findByRole('dialog', { name: 'キーボードショートカット' });
    expect(sheet).toBeVisible();
  });
});
