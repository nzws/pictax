import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SHORTCUTS, ariaKeyshortcuts, labelKey } from '../../app/shortcuts';
import type { Shortcut } from '../../app/shortcuts';
import { renderApp } from '../../test/render-app';

function compact(text: string | null): string {
  return (text ?? '').replaceAll(/\s/gu, '');
}

/** The control shows `label (K)` and announces the same shortcut through aria-keyshortcuts. */
function expectKeyLabel(control: HTMLElement, label: string, shortcut: Shortcut): void {
  const shown = control.textContent === '' ? control.title : control.textContent;
  expect(compact(shown)).toBe(compact(`${label} (${labelKey(shortcut)})`));
  expect(control).toHaveAttribute('aria-keyshortcuts', ariaKeyshortcuts(shortcut));
}

/** Every control announcing a shortcut shows its key, so none can drop the visible half. */
function expectEveryShortcutVisible(): void {
  for (const control of document.querySelectorAll<HTMLElement>('[aria-keyshortcuts]')) {
    const shown = `${control.textContent} ${control.title} ${control.closest('label')?.title ?? ''}`;
    expect(shown).toMatch(/\(.+\)/u);
  }
}

describe('controls with a keyboard shortcut', () => {
  it('show the key after their label on every screen', async () => {
    const { user } = await renderApp();
    const library = SHORTCUTS.library.keys;
    const grid = screen.getByLabelText('すべての写真の写真');
    await user.click(within(grid).getByRole('button', { name: /^DSC01001\./u }));

    const inspector = screen.getByRole('complementary', { name: '写真の情報' });
    const named = (name: string): HTMLElement => within(inspector).getByRole('button', { name });
    expectKeyLabel(named('採用'), '採用', library.pick);
    expectKeyLabel(named('未判定'), '未判定', library.unreview);
    expectKeyLabel(named('除外'), '除外', library.reject);
    expectKeyLabel(named('比較'), '比較', library.open);
    expectKeyLabel(named('編集'), '編集', library.edit);
    const star = within(inspector).getByRole('radio', { name: '星3つ' });
    expect(star.closest('label')).toHaveAttribute('title', '星3つ (3)');
    expect(star).toHaveAttribute('aria-keyshortcuts', '3');
    expectEveryShortcutVisible();

    await user.keyboard('{Enter}');
    const compare = SHORTCUTS.compare.keys;
    expectKeyLabel(
      await screen.findByRole('button', { name: 'ライブラリ' }),
      'ライブラリ',
      compare.back,
    );
    expectKeyLabel(screen.getByRole('button', { name: '100%' }), '100%', compare.zoom);
    expectEveryShortcutVisible();

    await user.keyboard('e');
    const editor = SHORTCUTS.editor.keys;
    expectKeyLabel(await screen.findByRole('button', { name: '戻る' }), '戻る', editor.back);
    expectKeyLabel(screen.getByRole('button', { name: '取り消す' }), '取り消す', editor.undo);
    expectKeyLabel(screen.getByRole('button', { name: 'やり直す' }), 'やり直す', editor.redo);
    expectKeyLabel(screen.getByRole('button', { name: 'グリッド' }), 'グリッド', editor.grid);
    expectKeyLabel(screen.getByRole('button', { name: '自動' }), '自動', editor.autoStraighten);
    expectEveryShortcutVisible();
  });

  it('show the key in the help menu and the guide', async () => {
    const { user } = await renderApp();

    await user.click(screen.getByRole('button', { name: 'ヘルプ' }));
    expectKeyLabel(
      await screen.findByRole('menuitem', { name: 'キーボードショートカット' }),
      'キーボードショートカット',
      SHORTCUTS.global.keys.help,
    );
    await user.click(screen.getByRole('menuitem', { name: '使い方ガイド' }));

    const guide = await screen.findByRole('dialog', { name: '使い方ガイド' });
    const { keys } = SHORTCUTS.guide;
    expectKeyLabel(within(guide).getByRole('button', { name: '次へ' }), '次へ', keys.next);
    expectKeyLabel(within(guide).getByRole('button', { name: 'スキップ' }), 'スキップ', keys.skip);
    await user.click(within(guide).getByRole('button', { name: '次へ' }));
    expectKeyLabel(within(guide).getByRole('button', { name: '戻る' }), '戻る', keys.previous);
    expect(within(guide).getByRole('heading', { name: 'ライブラリ' })).toBeVisible();
  });
});
