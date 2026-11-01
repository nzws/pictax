import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderApp } from '../../test/render-app';

function grid(): HTMLElement {
  return screen.getByLabelText('すべての写真の写真');
}

function photo(name: string): HTMLElement {
  return within(grid()).getByRole('button', { name: new RegExp(`^${name}\\.`, 'u') });
}

/** The corner checkbox of a photo cell. */
function checkbox(name: string): Element {
  const box = photo(name).querySelector('[data-select-toggle]');
  if (box === null) {
    throw new Error(`no checkbox on ${name}`);
  }
  return box;
}

/** File names (without extension) of the selected photos, in grid order. */
function pressedNames(): string[] {
  return within(grid())
    .getAllByRole('button', { pressed: true })
    .map((button) => (button.getAttribute('aria-label') ?? '').split('.')[0] ?? '');
}

describe('library grid keyboard', () => {
  it('moves the selection with the arrow keys and extends it with Shift', async () => {
    const { user } = await renderApp();
    await user.click(photo('DSC01001'));
    expect(pressedNames()).toStrictEqual(['DSC01001']);

    await user.keyboard('{ArrowRight}');
    expect(pressedNames()).toStrictEqual(['DSC01002']);

    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(pressedNames()).toStrictEqual(['DSC01002', 'DSC01003']);
  });

  it('adds and removes photos with Command-click', async () => {
    const { user } = await renderApp();
    await user.click(photo('DSC01001'));
    await user.keyboard('{Meta>}');
    await user.click(photo('DSC01003'));
    await user.click(photo('DSC01005'));
    await user.keyboard('{/Meta}');
    expect(pressedNames()).toStrictEqual(['DSC01001', 'DSC01003', 'DSC01005']);

    await user.keyboard('{Meta>}');
    await user.click(photo('DSC01003'));
    await user.keyboard('{/Meta}');
    expect(pressedNames()).toStrictEqual(['DSC01001', 'DSC01005']);
  });

  it('adds and removes photos with the corner checkbox', async () => {
    const { user } = await renderApp();
    await user.click(photo('DSC01001'));
    await user.click(checkbox('DSC01003'));
    expect(pressedNames()).toStrictEqual(['DSC01001', 'DSC01003']);

    await user.click(checkbox('DSC01001'));
    expect(pressedNames()).toStrictEqual(['DSC01003']);
  });

  it('moves down a row within a group, keeping the column', async () => {
    const { user } = await renderApp();
    await user.click(photo('DSC01002'));
    await user.keyboard('{ArrowDown}');
    // 1200px grid at the default size fits six columns, so one row down is six photos on.
    expect(pressedNames()).toStrictEqual(['DSC01008']);
  });

  it('picks, rejects and rates the selected photos from the keyboard', async () => {
    const { user } = await renderApp();
    await user.click(photo('DSC01001'));
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    await user.keyboard('p');
    await waitFor(() => {
      expect(photo('DSC01001')).toHaveAccessibleName(/採用/u);
    });
    expect(photo('DSC01002')).toHaveAccessibleName(/採用/u);

    await user.keyboard('{ArrowRight}x4');
    await waitFor(() => {
      expect(photo('DSC01003')).toHaveAccessibleName(/^DSC01003\.\w+、除外、星4$/u);
    });
  });
});
