import { expect, test } from '@playwright/test';

import { grid, open } from './helpers';

test('returning to the library restores where it was scrolled to', async ({ page }) => {
  await open(page);
  await expect(page.getByLabel(/^写真を読み込み中/u)).toBeHidden({ timeout: 15_000 });
  const list = grid(page);
  await expect(list.getByRole('button', { name: /^DSC01001\./u })).toBeVisible();

  const target = await list.evaluate((element) => {
    const offset = Math.floor((element.scrollHeight - element.clientHeight) * 0.7);
    element.scrollTop = offset;
    return offset;
  });
  expect(target).toBeGreaterThan(300);
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(target);
  const label = await list
    .getByRole('button', { name: /^DSC0\d+\./u })
    .nth(4)
    .getAttribute('aria-label');
  const [name] = String(label).split('、');
  const opened = list.getByRole('button', { name: new RegExp(`^${String(name)}`, 'u') });
  await opened.click();
  const scrolled = await list.evaluate((element) => element.scrollTop);

  await page.keyboard.press('e');
  await expect(page.getByRole('slider', { name: '傾き補正' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(opened).toBeFocused();
  expect(await grid(page).evaluate((element) => element.scrollTop)).toBeCloseTo(scrolled, -1);

  const sidebar = page.getByRole('navigation', { name: 'ライブラリ' });
  await sidebar.getByRole('button', { name: /^マーケット広場/u }).click();
  await expect(page.getByLabel('マーケット広場の写真')).toBeVisible();
  await sidebar.getByRole('button', { name: /^すべての写真/u }).click();
  await expect(opened).toHaveAttribute('aria-pressed', 'true');
  expect(await grid(page).evaluate((element) => element.scrollTop)).toBeCloseTo(scrolled, -1);
});
