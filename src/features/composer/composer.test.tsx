import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderApp } from '../../test/render-app';
import type { RenderedApp } from '../../test/render-app';

async function openComposerWithPickedPhotos({ user }: RenderedApp): Promise<void> {
  const grid = screen.getByLabelText('すべての写真の写真');
  await user.click(within(grid).getByRole('button', { name: /^DSC01001\./u }));
  await user.keyboard('{Shift>}{ArrowRight}{/Shift}p');
  await within(grid).findByRole('button', { name: /^DSC01002\.\w+、採用/u });
  await user.click(screen.getByRole('button', { name: '採用写真で下書きを作成' }));
  await screen.findByRole('textbox', { name: 'キャプション' });
}

function counter(label: string): string {
  return screen.getByText(label).parentElement?.textContent ?? '';
}

describe('composer', () => {
  it('counts caption characters, hashtags and mentions as you type', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await app.user.type(
      screen.getByRole('textbox', { name: 'キャプション' }),
      '朝の港 #helsinki @friend',
    );
    expect(counter('文字')).toBe('文字21/ 2,200');
    expect(counter('ハッシュタグ')).toBe('ハッシュタグ1/ 30');
    expect(counter('メンション')).toBe('メンション1/ 20');
    expect(screen.getByRole('button', { name: '投稿キューへ' })).toBeEnabled();
  });

  it('blocks queueing while the caption breaks an Instagram limit', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const caption = screen.getByRole('textbox', { name: 'キャプション' });
    await app.user.click(caption);
    await app.user.paste(Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(' '));

    expect(counter('ハッシュタグ')).toBe('ハッシュタグ31/ 30');
    expect(screen.getByRole('alert')).toHaveTextContent('ハッシュタグは30個までです（現在31個）。');
    expect(screen.getByRole('button', { name: '投稿キューへ' })).toBeDisabled();

    await app.user.clear(caption);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '投稿キューへ' })).toBeEnabled();
  });

  it('locks while its job is active and unlocks when the job is cancelled', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    await app.user.click(screen.getByRole('button', { name: '投稿キューへ' }));
    await screen.findByRole('button', { name: /^投稿キューで確認/u }, { timeout: 3000 });
    expect(screen.getByRole('textbox', { name: 'キャプション' })).toBeDisabled();

    const queue = screen.getByRole('region', { name: '投稿キュー' });
    await app.user.click(within(queue).getByRole('button', { name: '取り消す' }));

    const enqueue = await screen.findByRole('button', { name: '投稿キューへ' }, { timeout: 3000 });
    expect(enqueue).toBeEnabled();
    expect(screen.getByRole('textbox', { name: 'キャプション' })).toBeEnabled();
  });

  it('shows the picked photos in order with the first as the cover', async () => {
    const app = await renderApp();
    await openComposerWithPickedPhotos(app);
    const order = screen.getByRole('list', { name: 'カルーセルの順番' });
    const items = within(order).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(/カバー/u);
    expect(items[1]).not.toHaveTextContent(/カバー/u);
  });
});
