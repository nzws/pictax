import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

export const SHOTS = 'e2e/screenshots';

/** Screenshots once enter/exit transitions have settled, so dialogs are captured opaque. */
export async function shot(page: Page, name: string): Promise<void> {
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  );
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Opens the app as a returning user would see it: the first-launch guide skipped. */
export async function open(page: Page, path = '/'): Promise<void> {
  await page.goto(path);
  const guide = page.getByRole('dialog', { name: '使い方ガイド' });
  await guide.getByRole('button', { name: 'スキップ' }).click();
  await expect(guide).toBeHidden();
}

export function grid(page: Page): ReturnType<Page['getByLabel']> {
  return page.getByLabel('すべての写真の写真');
}
