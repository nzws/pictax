import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { renderApp } from '../../test/render-app';
import type { RenderedApp } from '../../test/render-app';

async function openSettings({ user }: RenderedApp): Promise<HTMLElement> {
  await user.click(screen.getByRole('button', { name: '設定' }));
  const dialog = await screen.findByRole('dialog', { name: '設定' });
  await within(dialog).findByLabelText('アプリ ID');
  return dialog;
}

function lastOpened(spy: MockInstance<(url: string) => Promise<void>>): string {
  const call = spy.mock.lastCall;
  if (call === undefined) {
    throw new Error('nothing was opened');
  }
  return call[0];
}

async function saveSettings({ user }: RenderedApp, dialog: HTMLElement): Promise<void> {
  await user.click(within(dialog).getByRole('button', { name: '保存' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: '設定' })).not.toBeInTheDocument();
  });
}

describe('settings secrets', () => {
  it('stores a secret in the keychain without ever showing it again', async () => {
    const app = await renderApp();
    let dialog = await openSettings(app);
    const secret = within(dialog).getByLabelText('アプリシークレット');
    expect(secret).toHaveAttribute('type', 'password');
    expect(within(dialog).getAllByText('未設定')).toHaveLength(2);

    await app.user.type(secret, 'app-secret-123');
    await saveSettings(app, dialog);
    await expect(app.backend.invoke('has_secret', { kind: 'instagramClientSecret' })).resolves.toBe(
      true,
    );

    dialog = await openSettings(app);
    await within(dialog).findByText('設定済み');
    expect(within(dialog).getByLabelText('アプリシークレット')).toHaveValue('');
  });

  it('deletes a stored secret', async () => {
    const app = await renderApp();
    await app.backend.invoke('set_secret', { kind: 'stagingSecretAccessKey', value: 'r2-key' });
    const dialog = await openSettings(app);

    await app.user.click(
      await within(dialog).findByRole('button', { name: 'シークレットアクセスキーを削除' }),
    );

    await waitFor(async () => {
      await expect(
        app.backend.invoke('has_secret', { kind: 'stagingSecretAccessKey' }),
      ).resolves.toBe(false);
    });
    expect(within(dialog).getAllByText('未設定')).toHaveLength(2);
  });
});

describe('instagram connection', () => {
  it('connects through the system browser and the pasted redirect, then disconnects', async () => {
    const app = await renderApp();
    const opened = vi.spyOn(app.backend, 'openExternal').mockResolvedValue();
    const dialog = await openSettings(app);
    await app.user.type(within(dialog).getByLabelText('アプリ ID'), '1234567890');
    await app.user.type(within(dialog).getByLabelText('構成 ID'), '1087320874334104');
    await app.user.type(
      within(dialog).getByLabelText('リダイレクト URI'),
      'https://localhost/callback',
    );
    await app.user.type(within(dialog).getByLabelText('アプリシークレット'), 'app-secret-123');

    await app.user.click(within(dialog).getByRole('button', { name: 'Instagram に接続' }));

    await waitFor(() => {
      expect(opened).toHaveBeenCalledWith(
        expect.stringMatching(/^https:\/\/www\.facebook\.com\/v26\.0\/dialog\/oauth\?/u),
      );
    });
    const state = new URL(lastOpened(opened)).searchParams.get('state');
    await app.user.click(await within(dialog).findByLabelText(/^リダイレクト先 URL/u));
    await app.user.paste(`https://localhost/callback?code=AQB123&state=${state}#_=_`);
    await app.user.click(within(dialog).getByRole('button', { name: '接続を完了' }));

    const account = await within(dialog).findByText(/^@/u);
    expect(account).toHaveTextContent('@pictax.demo');
    // A business system user token never expires, so no expiry is shown.
    expect(dialog).not.toHaveTextContent(/有効期限/u);

    await app.user.click(within(dialog).getByRole('button', { name: '接続を解除' }));
    await within(dialog).findByRole('button', { name: 'Instagram に接続' });
    await expect(app.backend.invoke('instagram_status')).resolves.toMatchObject({
      connected: false,
    });
  });
});
