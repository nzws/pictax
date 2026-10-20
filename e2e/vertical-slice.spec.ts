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

/** Opens the app as a returning user would see it: the first-launch guide skipped. */
async function open(page: Page, path = '/'): Promise<void> {
  await page.goto(path);
  const guide = page.getByRole('dialog', { name: '使い方ガイド' });
  await guide.getByRole('button', { name: 'スキップ' }).click();
  await expect(guide).toBeHidden();
}

function grid(page: Page): ReturnType<Page['getByLabel']> {
  return page.getByLabel('すべての写真の写真');
}

test('folder to published carousel on the mock publisher', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);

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
  await expect(queue.getByText('承認待ち')).toBeVisible({ timeout: 30_000 });
  await shot(page, '05-queue');

  await queue.getByRole('button', { name: '公開する' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'この内容で公開しますか？' });
  await expect(confirm).toContainText('3枚');
  await expect(confirm).toContainText('ヘルシンキの朝。');
  await shot(page, '06-publish-confirm');
  await confirm.getByRole('button', { name: '公開する' }).click();

  await expect(queue.getByText('公開済み')).toBeVisible({ timeout: 15_000 });
  await expect(queue.getByRole('link', { name: 'Instagram で見る' })).toBeVisible();
  await shot(page, '07-published');
});

test('settings dialog', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '設定' }).click();
  const dialog = page.getByRole('dialog', { name: '設定' });
  await expect(dialog.getByRole('group', { name: '投稿先' })).toBeVisible();
  await expect(dialog.getByText('未接続').first()).toBeVisible();
  await shot(page, '08-settings');
});

/** The address Instagram would redirect to for the authorization page the app opened last. */
async function redirectFor(page: Page): Promise<string> {
  const opened = await page.evaluate(() => document.documentElement.dataset['opened'] ?? '');
  const state = new URL(opened).searchParams.get('state') ?? '';
  return `https://localhost/callback?code=AQB123&state=${state}#_`;
}

test('connects an Instagram account from settings', async ({ page }) => {
  await page.addInitScript(() => {
    // Record the authorization page instead of leaving the app for instagram.com.
    globalThis.open = (url) => {
      document.documentElement.dataset['opened'] = String(url);
      return null;
    };
  });
  await open(page);
  await page.getByRole('button', { name: '設定' }).click();
  const dialog = page.getByRole('dialog', { name: '設定' });
  await dialog.getByLabel('アプリ ID').fill('1234567890');
  await dialog.getByLabel('リダイレクト URI').fill('https://localhost/callback');
  await dialog.getByLabel('アプリシークレット').fill('app-secret');
  await dialog.getByRole('button', { name: 'Instagram に接続' }).click();
  const redirect = dialog.getByLabel(/^リダイレクト先 URL/u);
  await expect(redirect).toBeVisible();
  await redirect.scrollIntoViewIfNeeded();
  await shot(page, '09-settings-instagram-redirect');

  await redirect.fill(await redirectFor(page));
  await dialog.getByRole('button', { name: '接続を完了' }).click();
  await expect(dialog.getByText('@pictax.demo')).toBeVisible();
  await expect(dialog.getByText('設定済み')).toBeVisible();
  await shot(page, '10-settings-instagram-connected');
});

test('first-launch guide walks the workflow and finishes', async ({ page }) => {
  await page.goto('/');
  const guide = page.getByRole('dialog', { name: '使い方ガイド' });
  const titles = [
    'フォルダの追加',
    'ライブラリ',
    '比較と選定',
    '編集',
    '下書きとキャプション',
    '投稿キューと承認',
  ];
  for (const [index, title] of titles.entries()) {
    await expect(guide.getByRole('heading', { name: title })).toBeVisible();
    await shot(page, `11-guide-${index + 1}`);
    // On the last step → does nothing, which the 完了 click below relies on.
    await page.keyboard.press('ArrowRight');
  }
  await guide.getByRole('button', { name: '完了' }).click();
  await expect(guide).toBeHidden();

  await page.keyboard.press('?');
  const sheet = page.getByRole('dialog', { name: 'キーボードショートカット' });
  await expect(sheet.getByRole('region', { name: 'ライブラリ' })).toBeVisible();
  await shot(page, '12-shortcuts');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await page.getByRole('button', { name: 'ヘルプ' }).click();
  await shot(page, '13-help-menu');
  await page.getByRole('menuitem', { name: '使い方ガイド' }).click();
  await expect(guide.getByRole('heading', { name: 'フォルダの追加' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(guide).toBeHidden();
});

test('first-launch guide on an empty library ends by adding a folder', async ({ page }) => {
  await page.goto('/?data=empty');
  const guide = page.getByRole('dialog', { name: '使い方ガイド' });
  await guide.getByRole('button', { name: '次へ' }).click();
  for (let step = 0; step < 4; step += 1) {
    await page.keyboard.press('Enter');
  }
  await expect(guide.getByRole('heading', { name: '投稿キューと承認' })).toBeVisible();
  await shot(page, '14-guide-empty-last');
  await guide.getByRole('button', { name: 'フォルダを追加' }).click();
  await expect(guide).toBeHidden();
  await expect(
    page
      .getByRole('navigation', { name: 'ライブラリ' })
      .getByRole('button', { name: /Lapland extras/u }),
  ).toBeVisible();
});

test('key labels fit at the narrowest window', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await open(page);
  await grid(page)
    .getByRole('button', { name: /^DSC01001\./u })
    .click();
  const inspector = page.getByRole('complementary', { name: '写真の情報' });
  await expect(inspector.getByRole('button', { name: '採用', exact: true })).toContainText('(P)');
  await shot(page, '15-keys-library-1024');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '100%' })).toContainText('(Space)');
  await shot(page, '16-keys-compare-1024');
  await page.keyboard.press('e');
  await expect(page.getByRole('button', { name: '戻る' })).toContainText('(Esc)');
  await shot(page, '17-keys-editor-1024');
  await page.keyboard.press('?');
  const sheet = page.getByRole('dialog', { name: 'キーボードショートカット' });
  await expect(sheet.getByRole('region', { name: '編集' })).toContainText('表示中');
  await shot(page, '18-shortcuts-1024');
});

test('editor guides straightening with a grid', async ({ page }) => {
  await open(page);
  await grid(page)
    .getByRole('button', { name: /^DSC01001\./u })
    .click();
  await page.keyboard.press('e');
  const fine = page.locator('svg[data-guide="fine"]');
  const thirds = page.locator('svg[data-guide="thirds"]');
  await expect(fine).toHaveAttribute('data-shown', 'false');

  const straighten = page.getByRole('slider', { name: '傾き補正' });
  await straighten.focus();
  for (let step = 0; step < 25; step += 1) {
    await page.keyboard.press('ArrowRight');
  }
  await expect(page.getByText('+2.5°')).toBeVisible();
  await expect(fine).toHaveAttribute('data-shown', 'true');
  await shot(page, '19-straighten-grid');
  await page.getByRole('button', { name: '戻る' }).focus();
  await expect(fine).toHaveAttribute('data-shown', 'false');

  const toggle = page.getByRole('button', { name: 'グリッド' });
  await expect(toggle).toContainText('(G)');
  await page.keyboard.press('g');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(fine).toHaveAttribute('data-shown', 'true');

  const crop = page.getByRole('button', { name: /^切り抜き範囲/u });
  const corner = await crop.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return { x: bounds.x + 4, y: bounds.y + 4 };
  });
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x + 80, corner.y + 60, { steps: 5 });
  await expect(thirds).toHaveAttribute('data-shown', 'true');
  await expect(fine).toHaveAttribute('data-shown', 'false');
  await shot(page, '20-crop-thirds');
  await page.mouse.up();
  await expect(thirds).toHaveAttribute('data-shown', 'false');
  await expect(fine).toHaveAttribute('data-shown', 'true');

  await page.keyboard.press('g');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(fine).toHaveAttribute('data-shown', 'false');

  const auto = page.getByRole('button', { name: '自動' });
  await expect(auto).toContainText('(L)');
  await expect(straighten).toHaveAttribute('aria-valuenow', '2.5');
  await page.keyboard.press('l');
  await expect(auto).toHaveAttribute('aria-busy', 'true');
  await page.screenshot({ path: `${SHOTS}/21-auto-straighten-busy.png` });
  await expect(auto).toHaveAttribute('aria-busy', 'false');
  const levelled = await straighten.getAttribute('aria-valuenow');
  expect(levelled).not.toBe('2.5');
  await expect(fine).toHaveAttribute('data-shown', 'true');
  await shot(page, '22-auto-straightened');
  await expect(fine).toHaveAttribute('data-shown', 'false');
  await page.keyboard.press('Meta+z');
  await expect(straighten).toHaveAttribute('aria-valuenow', '2.5');
});

test('auto straighten reports a photo with no line to level by', async ({ page }) => {
  await open(page);
  await grid(page)
    .getByRole('button', { name: /^DSC01003\./u })
    .click();
  await page.keyboard.press('e');
  await page.getByRole('button', { name: '自動' }).click();
  await expect(page.getByText('水平を検出できませんでした')).toBeVisible();
  await expect(page.getByRole('slider', { name: '傾き補正' })).toHaveAttribute(
    'aria-valuenow',
    '0',
  );
  await shot(page, '23-auto-straighten-none');
});
