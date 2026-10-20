import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Backend } from '../../api/backend';
import type { JobSummary } from '../../bindings/JobSummary';
import { renderApp } from '../../test/render-app';
import type { RenderedApp } from '../../test/render-app';

/** Queues a two-photo draft through the backend and waits until it needs approval. */
async function jobAwaitingApproval({ backend, user }: RenderedApp): Promise<JobSummary> {
  const photos = await backend.invoke('list_photos', { filter: {} });
  const draft = await backend.invoke('create_draft', {
    title: '港の朝',
    aspect: 'portrait',
    photoIds: photos.slice(0, 2).map((photo) => photo.id),
  });
  await backend.invoke('update_draft', {
    draftId: draft.id,
    patch: { caption: '朝の港 #helsinki' },
  });
  const job = await backend.invoke('enqueue_draft', { draftId: draft.id });
  await user.click(screen.getByRole('button', { name: /投稿キュー/u }));
  await screen.findByRole('button', { name: '公開する' }, { timeout: 3000 });
  return job;
}

/** Records `approve_publish` calls made from now on. */
function watchApprovals(backend: Backend): () => unknown[][] {
  const invoke = vi.spyOn(backend, 'invoke');
  return () => invoke.mock.calls.filter(([command]) => command === 'approve_publish');
}

describe('publish confirmation', () => {
  it('shows what will be published and does nothing until the confirm button', async () => {
    const app = await renderApp();
    await jobAwaitingApproval(app);
    const approvals = watchApprovals(app.backend);

    await app.user.click(screen.getByRole('button', { name: '公開する' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'この内容で公開しますか？' });
    expect(dialog).toHaveTextContent('朝の港 #helsinki');
    expect(dialog).toHaveTextContent('2枚（1枚目がカバー）');
    expect(approvals()).toHaveLength(0);

    await app.user.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(approvals()).toHaveLength(0);
  });

  it('publishes exactly once after the explicit confirm', async () => {
    const app = await renderApp();
    const job = await jobAwaitingApproval(app);
    const approvals = watchApprovals(app.backend);

    await app.user.click(screen.getByRole('button', { name: '公開する' }));
    const dialog = await screen.findByRole('alertdialog');
    await app.user.click(within(dialog).getByRole('button', { name: '公開する' }));

    await screen.findByText('公開済み', { selector: 'span' }, { timeout: 3000 });
    expect(approvals()).toStrictEqual([['approve_publish', { jobId: job.id }]]);
    const permalink = screen.getByRole('link', { name: 'Instagram で見る' });
    expect(permalink).toHaveAttribute(
      'href',
      expect.stringMatching(/^https:\/\/www\.instagram\.com\/p\//u),
    );

    const opened = vi.spyOn(app.backend, 'openExternal').mockResolvedValue();
    await app.user.click(permalink);
    expect(opened).toHaveBeenCalledWith(permalink.getAttribute('href'));
  });

  it('shows the frozen rendered images that will be posted', async () => {
    const app = await renderApp();
    await jobAwaitingApproval(app);
    const [job] = await app.backend.invoke('list_jobs');

    await app.user.click(screen.getByRole('button', { name: '公開する' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'この内容で公開しますか？' });

    const shown = within(dialog)
      .getAllByRole('img')
      .map((image) => image.getAttribute('src'));
    expect(shown).toStrictEqual(job?.renderedPaths.map((path) => app.backend.fileUrl(path)));
    expect(shown).toHaveLength(2);
    expect(within(dialog).getByRole('img', { name: 'カバー写真' })).toBe(
      within(dialog).getAllByRole('img')[0],
    );
  });
});
