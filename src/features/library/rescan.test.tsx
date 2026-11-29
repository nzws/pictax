import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createFakeBackend } from '../../api/fake/fake-backend';
import { App } from '../../app';
import type { AppEvent } from '../../bindings/AppEvent';
import { renderApp } from '../../test/render-app';

describe('folder rescan', () => {
  it('rescans every folder', async () => {
    const { backend, user } = await renderApp();
    const roots = await backend.invoke('list_library_roots');
    expect(roots.length).toBeGreaterThan(0);
    const invoke = vi.spyOn(backend, 'invoke');

    await user.click(screen.getByRole('button', { name: 'フォルダを再スキャン' }));

    await waitFor(() => {
      const rescanned = invoke.mock.calls
        .filter(([command]) => command === 'rescan_library_root')
        .map((call): unknown => call.at(1));
      expect(rescanned).toStrictEqual(roots.map((root) => ({ rootId: root.id })));
    });
  });

  it('reports a folder that cannot be read', async () => {
    const backend = createFakeBackend({ importBatchMs: 1, importBatchSize: 500, onboarded: true });
    const handlers: ((event: AppEvent) => void)[] = [];
    const listen = backend.listen.bind(backend);
    backend.listen = (handler) => {
      handlers.push(handler);
      return listen(handler);
    };
    render(<App backend={backend} />);
    await screen.findAllByRole('button', { name: /^DSC/u }, { timeout: 3000 });
    const roots = await backend.invoke('list_library_roots');
    const unreadable = roots.slice(0, 1).map((root): AppEvent => ({
      type: 'importProgress',
      progress: {
        rootId: root.id,
        discovered: 0,
        processed: 0,
        failed: 0,
        done: true,
        error: 'cannot read',
      },
    }));
    expect(unreadable).toHaveLength(1);

    act(() => {
      for (const event of unreadable) {
        for (const handler of handlers) {
          handler(event);
        }
      }
    });

    await expect(screen.findByText(/を読み込めません/u)).resolves.toBeInstanceOf(HTMLElement);
  });
});
