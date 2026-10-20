import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Backend } from '../../api/backend';
import { createFakeBackend } from '../../api/fake/fake-backend';
import type { FakeScenario } from '../../api/fake/fake-backend';
import { App } from '../../app';
import { renderApp } from '../../test/render-app';

function firstLaunch(scenario: FakeScenario = 'demo'): Backend {
  return createFakeBackend({ importBatchMs: 1, importBatchSize: 500, scenario });
}

/** The open guide, once focus has moved into it. */
async function guide(): Promise<HTMLElement> {
  const dialog = await screen.findByRole('dialog', { name: '使い方ガイド' });
  await waitFor(() => {
    expect(dialog).toContainElement(
      document.activeElement instanceof HTMLElement ? document.activeElement : null,
    );
  });
  return dialog;
}

async function seen(backend: Backend): Promise<boolean> {
  const settings = await backend.invoke('get_settings');
  return settings.onboardingCompleted;
}

describe('first-launch guide', () => {
  it('opens on first launch and stays closed after it is skipped', async () => {
    const backend = firstLaunch();
    const user = userEvent.setup();
    const first = render(<App backend={backend} />);

    await user.click(within(await guide()).getByRole('button', { name: 'スキップ' }));

    await waitFor(async () => {
      await expect(seen(backend)).resolves.toBe(true);
    });
    first.unmount();
    render(<App backend={backend} />);
    await screen.findAllByRole('button', { name: /^DSC/u }, { timeout: 3000 });
    expect(screen.queryByRole('dialog', { name: '使い方ガイド' })).not.toBeInTheDocument();
  });

  it('does not open once it has been seen', async () => {
    await renderApp();

    expect(screen.queryByRole('dialog', { name: '使い方ガイド' })).not.toBeInTheDocument();
  });

  it('pages with the arrow keys and closes with Escape, which counts as seen', async () => {
    const backend = firstLaunch();
    const user = userEvent.setup();
    render(<App backend={backend} />);
    const dialog = await guide();
    expect(within(dialog).getByRole('heading', { name: 'フォルダの追加' })).toBeVisible();

    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(within(dialog).getByRole('heading', { name: '比較と選定' })).toBeVisible();
    expect(within(dialog).getByText('3 / 6')).toBeVisible();
    await user.keyboard('{ArrowLeft}');
    expect(within(dialog).getByRole('heading', { name: 'ライブラリ' })).toBeVisible();

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '使い方ガイド' })).not.toBeInTheDocument();
    });
    await expect(seen(backend)).resolves.toBe(true);
  });

  it('ends by adding a folder when the library is empty', async () => {
    const backend = firstLaunch('empty');
    const user = userEvent.setup();
    render(<App backend={backend} />);
    const dialog = await guide();

    await user.keyboard('{Enter}{Enter}{Enter}{Enter}{Enter}');
    expect(within(dialog).getByRole('heading', { name: '投稿キューと承認' })).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'フォルダを追加' }));

    const library = screen.getByRole('navigation', { name: 'ライブラリ' });
    await within(library).findByRole('button', { name: /Lapland extras/u });
    await expect(seen(backend)).resolves.toBe(true);
  });
});

describe('guide from the help menu', () => {
  it('opens again at the first step and finishes with 完了 when folders exist', async () => {
    const { user } = await renderApp();

    await user.click(screen.getByRole('button', { name: 'ヘルプ' }));
    await user.click(await screen.findByRole('menuitem', { name: '使い方ガイド' }));
    const dialog = await guide();
    expect(within(dialog).getByRole('heading', { name: 'フォルダの追加' })).toBeVisible();

    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
    await user.click(within(dialog).getByRole('button', { name: '完了' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '使い方ガイド' })).not.toBeInTheDocument();
    });
  });
});
