import { setTimeout as sleep } from 'node:timers/promises';

import { screen, within } from '@testing-library/react';
import { vi } from 'vitest';

import type { Backend } from '../api/backend';
import type { PhotoId } from '../bindings/PhotoId';
import type { RenderedApp } from './render-app';

/** Picks the first two photos of the demo library and opens a draft made from them. */
export async function openComposerWithPickedPhotos({ user }: RenderedApp): Promise<void> {
  const grid = screen.getByLabelText('すべての写真の写真');
  await user.click(within(grid).getByRole('button', { name: /^DSC01001\./u }));
  await user.keyboard('{Shift>}{ArrowRight}{/Shift}p');
  await within(grid).findByRole('button', { name: /^DSC01002\.\w+、採用/u });
  await user.click(screen.getByRole('button', { name: '採用写真で下書きを作成' }));
  await screen.findByRole('combobox', { name: 'キャプション' });
}

/** Runs `gate` before every `update_draft`, which can hold the save or fail it. */
export function gateDraftSaves(backend: Backend, gate: () => Promise<void>): void {
  const original = backend.invoke.bind(backend);
  vi.spyOn(backend, 'invoke').mockImplementation(async (command, ...args) => {
    if (command === 'update_draft') {
      await gate();
    }
    return original(command, ...args);
  });
}

/** Longer than the composer's autosave pause, so a typed change has been sent. */
export async function afterAutosave(): Promise<void> {
  await sleep(700);
}

/** The first photo of the only draft. */
export async function draftCover(backend: Backend): Promise<PhotoId> {
  const [draft] = await backend.invoke('list_drafts');
  const cover = draft?.photoIds[0];
  if (cover === undefined) {
    throw new Error('the draft has no photos');
  }
  return cover;
}
