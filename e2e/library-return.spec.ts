import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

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

/** File names in the topmost row whose cells are at least half visible in the grid. */
function topRow(page: Page): Promise<string[]> {
  return grid(page).evaluate((element) => {
    const { top } = element.getBoundingClientRect();
    const visible = [...element.querySelectorAll<HTMLElement>('[data-photo-id]')]
      .map((cell) => ({ cell, box: cell.getBoundingClientRect() }))
      .filter(({ box }) => box.top + box.height / 2 >= top);
    const rowTop = Math.min(...visible.map(({ box }) => box.top));
    return visible
      .filter(({ box }) => Math.abs(box.top - rowTop) < 1)
      .map(({ cell }) => cell.getAttribute('aria-label')?.split('、')[0] ?? '');
  });
}

test('a remembered scroll position wins over an off-screen selection', async ({ page }) => {
  await open(page);
  await expect(page.getByLabel(/^写真を読み込み中/u)).toBeHidden({ timeout: 15_000 });
  const list = grid(page);
  await list.getByRole('button', { name: /^DSC01001\./u }).click();
  const target = await list.evaluate((element) => {
    const offset = Math.floor((element.scrollHeight - element.clientHeight) * 0.7);
    element.scrollTop = offset;
    return offset;
  });
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(target);

  const sidebar = page.getByRole('navigation', { name: 'ライブラリ' });
  await sidebar.getByRole('button', { name: /^マーケット広場/u }).click();
  await expect(page.getByLabel('マーケット広場の写真')).toBeVisible();
  await sidebar.getByRole('button', { name: /^すべての写真/u }).click();
  await expect
    .poll(() => grid(page).evaluate((element) => element.scrollTop))
    .toBeGreaterThan(target - 8);
});

test('the same photos stay on top after the window or thumbnail size changes', async ({ page }) => {
  await open(page);
  await expect(page.getByLabel(/^写真を読み込み中/u)).toBeHidden({ timeout: 15_000 });
  await page.getByRole('button', { name: 'サムネイル大' }).click();
  const list = grid(page);
  const target = await list.evaluate((element) => {
    const offset = Math.floor((element.scrollHeight - element.clientHeight) * 0.6);
    element.scrollTop = offset;
    return offset;
  });
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(target);
  await expect.poll(() => topRow(page)).not.toHaveLength(0);
  const [before = ''] = await topRow(page);
  await list.getByRole('button', { name: new RegExp(`^${before}`, 'u') }).click();

  await page.keyboard.press('e');
  await expect(page.getByRole('slider', { name: '傾き補正' })).toBeVisible();
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.keyboard.press('Escape');

  await expect(page.getByRole('button', { name: 'サムネイル大' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect.poll(() => topRow(page)).toContain(before);
});
