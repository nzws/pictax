import { render, screen } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { UserEvent } from '@testing-library/user-event';

import type { Backend } from '../api/backend';
import { createFakeBackend } from '../api/fake/fake-backend';
import type { FakeBackendOptions } from '../api/fake/fake-backend';
import { App } from '../app';

export interface RenderedApp extends RenderResult {
  backend: Backend;
  user: UserEvent;
}

/**
 * The whole app on a fast fake backend: the library imports in one batch, and the first-launch
 * guide counts as seen unless `onboarded: false` is passed.
 */
export async function renderApp(options: FakeBackendOptions = {}): Promise<RenderedApp> {
  const backend = createFakeBackend({
    importBatchMs: 1,
    importBatchSize: 500,
    jobStepMs: 5,
    analysisMs: 1,
    onboarded: true,
    ...options,
  });
  const user = userEvent.setup();
  const result = render(<App backend={backend} />);
  await screen.findAllByRole('button', { name: /^DSC/u }, { timeout: 3000 });
  return { ...result, backend, user };
}
