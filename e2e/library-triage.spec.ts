import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { grid, open } from './helpers';

async function dragTo(page: Page, from: Locator, to: Locator): Promise<void> {
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  if (start === null || end === null) {
    throw new Error('drag ends are not visible');
  }
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 12, start.y + start.height / 2, { steps: 3 });
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
  await page.mouse.up();
}

function groups(page: Page): Locator {
  return page.getByRole('region', { name: /^グループ/u });
}

test('dragging selected photos onto a sidebar group moves them all', async ({ page }) => {
  await open(page);
  await expect(page.getByLabel(/^写真を読み込み中/u)).toBeHidden({ timeout: 15_000 });
  const list = grid(page);
  const first = list.getByRole('button', { name: /^DSC01001\./u });
  const second = list.getByRole('button', { name: /^DSC01002\./u });
  await first.click();
  await second.click({ modifiers: ['Meta'] });
  const targetTitle = String(await groups(page).getByRole('button').last().getAttribute('title'));
  const targetName = targetTitle.replace(/（.*$/u, '');
  const target = groups(page).getByTitle(targetTitle, { exact: true });

  await dragTo(page, second, target);

  await expect(page.getByText('2枚を移動しました')).toBeVisible();
  const moved = page.getByLabel(`${targetName}の写真`);
  // The dnd-kit sensor swallows clicks for 50 ms after a drop, so retry the click until the list opens.
  await expect(async () => {
    await target.click();
    await expect(moved).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(moved.getByRole('button', { name: /^DSC01001\./u })).toBeVisible();
  await expect(moved.getByRole('button', { name: /^DSC01002\./u })).toBeVisible();
});

test('a group whose photos are all dragged away disappears', async ({ page }) => {
  await open(page);
  await expect(page.getByLabel(/^写真を読み込み中/u)).toBeHidden({ timeout: 15_000 });
  const source = groups(page).getByRole('button').first();
  const sourceTitle = String(await source.getAttribute('title'));
  await source.click();
  const sourceName = sourceTitle.replace(/（.*$/u, '');
  const photos = page.getByLabel(`${sourceName}の写真`);
  await photos.getByRole('button', { name: /^DSC/u }).first().click();
  await page.keyboard.press('Meta+a');

  await dragTo(
    page,
    photos.getByRole('button', { name: /^DSC/u }).first(),
    groups(page).getByRole('button').last(),
  );

  await expect(page.getByText(/枚を移動しました$/u)).toBeVisible();
  await expect(groups(page).getByTitle(sourceTitle, { exact: true })).toHaveCount(0);
});

test('a sidebar group takes a drop while its grid header is on screen too', async ({ page }) => {
  await open(page);
  await expect(page.getByLabel(/^写真を読み込み中/u)).toBeHidden({ timeout: 15_000 });
  const list = grid(page);
  const firstTitle = String(await groups(page).getByRole('button').first().getAttribute('title'));
  const firstName = firstTitle.replace(/（.*$/u, '');
  await expect(list.getByRole('heading', { name: firstName, level: 3 })).toBeVisible();
  // The first group has fewer photos than this, so this one sits in a later group.
  const photo = list.getByRole('button', { name: /^DSC/u }).nth(10);
  await photo.scrollIntoViewIfNeeded();
  await photo.click();

  await dragTo(page, photo, groups(page).getByTitle(firstTitle, { exact: true }));

  await expect(page.getByText('1枚を移動しました')).toBeVisible();
});

test('a grid group header takes a drop while its sidebar row is mounted too', async ({ page }) => {
  await open(page);
  await expect(page.getByLabel(/^写真を読み込み中/u)).toBeHidden({ timeout: 15_000 });
  const list = grid(page);
  const firstTitle = String(await groups(page).getByRole('button').first().getAttribute('title'));
  const firstName = firstTitle.replace(/（.*$/u, '');
  const header = list.getByRole('heading', { name: firstName, level: 3 });
  const photo = list.getByRole('button', { name: /^DSC/u }).nth(10);
  await photo.click();

  await dragTo(page, photo, header);

  await expect(page.getByText('1枚を移動しました')).toBeVisible();
});
