import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const SHOTS = 'e2e/screenshots';

/** Screenshots once enter/exit transitions have settled, so dialogs are captured opaque. */
async function shot(page: Page, name: string): Promise<void> {
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  );
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

function grid(page: Page): ReturnType<Page['getByLabel']> {
  return page.getByLabel('すべての写真の写真');
}

test('folder to published carousel on the mock publisher', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');

  await expect(grid(page).getByRole('button', { name: /^DSC01001\./u })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'ヘルシンキ大聖堂' })).toBeVisible();
  await grid(page)
    .getByRole('button', { name: /^DSC01004\./u })
    .click();
  await shot(page, '01-library');

  await page.getByRole('button', { name: 'このグループを比較' }).first().click();
  await expect(page.getByRole('list', { name: 'フィルムストリップ' })).toBeVisible();
  await page.keyboard.press('Home');
  const firstFrame = page
    .getByRole('list', { name: 'フィルムストリップ' })
    .getByRole('button')
    .first();
  await firstFrame.click();
  for (const key of ['p', 'ArrowRight', 'p', 'ArrowRight', 'p']) {
    await page.keyboard.press(key);
  }
  await expect(page.getByText('採用 3')).toBeVisible();
  await shot(page, '02-compare');

  await page.keyboard.press('e');
  const exposure = page.getByRole('slider', { name: '露出' });
  await expect(exposure).toBeVisible();
  await exposure.focus();
  for (let step = 0; step < 6; step += 1) {
    await page.keyboard.press('ArrowRight');
  }
  await expect(page.getByText('+0.30 EV')).toBeVisible();
  await expect(page.getByText('保存済み')).toBeVisible();
  await shot(page, '03-editor');

  await page.getByRole('button', { name: '戻る' }).click();
  await page.getByRole('button', { name: '下書きを作成' }).click();
  const order = page.getByRole('list', { name: 'カルーセルの順番' });
  await expect(order.getByRole('listitem')).toHaveCount(3);
  const firstName = String(await order.getByRole('listitem').first().textContent());

  const grip = order.getByRole('button', { name: /^1枚目 .* を並べ替え$/u });
  await grip.focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(200);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(200);
  await page.keyboard.press('Space');
  await page.waitForTimeout(200);
  await expect(order.getByRole('listitem').first()).not.toHaveText(firstName);

  await page
    .getByRole('textbox', { name: 'キャプション' })
    .fill('ヘルシンキの朝。 #helsinki #finland');
  await expect(page.getByText('ハッシュタグ').locator('..')).toContainText('2');
  await shot(page, '04-composer');

  await page.getByRole('button', { name: '投稿キューへ' }).click();
  const queue = page.getByRole('region', { name: '投稿キュー' });
  await expect(queue.getByText('公開待ち')).toBeVisible({ timeout: 30_000 });
  await shot(page, '05-queue');

  await queue.getByRole('button', { name: '公開する' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'この内容で公開しますか？' });
  await expect(confirm).toContainText('3枚（1枚目がカバー）');
  await expect(confirm).toContainText('ヘルシンキの朝。');
  await shot(page, '06-publish-confirm');
  await confirm.getByRole('button', { name: '公開する' }).click();

  await expect(queue.getByText('公開済み')).toBeVisible({ timeout: 15_000 });
  await expect(queue.getByRole('link', { name: 'Instagram で見る' })).toBeVisible();
  await shot(page, '07-published');
});

test('settings dialog', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '設定' }).click();
  const dialog = page.getByRole('dialog', { name: '設定' });
  await expect(dialog.getByRole('group', { name: '公開方法' })).toBeVisible();
  await expect(dialog.getByText('未接続').first()).toBeVisible();
  await shot(page, '08-settings');
});
