import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { AppEvent } from '../../bindings/AppEvent';
import type { Draft } from '../../bindings/Draft';
import type { JobState } from '../../bindings/JobState';
import type { JobSummary } from '../../bindings/JobSummary';
import type { Backend } from '../backend';
import { BackendError } from '../backend-error';
import { createFakeBackend } from './fake-backend';
import type { FakeBackendOptions } from './fake-backend';

const STEP_MS = 100;

function required<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error('expected a value');
  }
  return value;
}

function jobStates(events: readonly AppEvent[]): Set<JobState> {
  return new Set(events.flatMap((event) => (event.type === 'jobChanged' ? [event.job.state] : [])));
}

function lastProgress(events: readonly AppEvent[]): unknown {
  return events
    .flatMap((event) => (event.type === 'importProgress' ? [event.progress] : []))
    .at(-1);
}

/** A fake backend on fake timers with its event log; restores real timers afterwards. */
async function start(options: FakeBackendOptions = {}): Promise<{
  backend: Backend;
  events: AppEvent[];
}> {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const backend = createFakeBackend({
    importBatchMs: 1,
    importBatchSize: 200,
    jobStepMs: STEP_MS,
    ...options,
  });
  const events: AppEvent[] = [];
  await backend.listen((event) => {
    events.push(event);
  });
  return { backend, events };
}

async function importAll(backend: Backend): Promise<void> {
  await vi.advanceTimersByTimeAsync(10_000);
  await expect(backend.invoke('list_photos', { filter: {} })).resolves.not.toHaveLength(0);
}

async function draftWithPhotos(backend: Backend, count: number, caption = ''): Promise<Draft> {
  const photos = await backend.invoke('list_photos', { filter: {} });
  const draft = await backend.invoke('create_draft', {
    title: 'ヘルシンキ',
    aspect: 'portrait',
    photoIds: photos.slice(0, count).map((photo) => photo.id),
  });
  return backend.invoke('update_draft', { draftId: draft.id, patch: { caption } });
}

async function latestJob(backend: Backend): Promise<JobSummary> {
  const [job] = await backend.invoke('list_jobs');
  return required(job);
}

describe('fake backend import', () => {
  it('reveals photos batch by batch', async () => {
    const { backend } = await start({ importBatchMs: 50, importBatchSize: 10 });
    await expect(backend.invoke('list_photos', { filter: {} })).resolves.toStrictEqual([]);
    await vi.advanceTimersByTimeAsync(60);
    await expect(backend.invoke('list_photos', { filter: {} })).resolves.toHaveLength(10);
  });

  it('finishes with a done progress event and three shooting days', async () => {
    const { backend, events } = await start({ importBatchMs: 50, importBatchSize: 10 });
    await importAll(backend);
    expect(lastProgress(events)).toMatchObject({ done: true, processed: 122, discovered: 122 });
    const days = await backend.invoke('list_days');
    expect(days.map((day) => day.day)).toStrictEqual(['2026-09-12', '2026-09-13', '2026-09-14']);
  });
});

describe('fake backend publish queue', () => {
  it('walks a job through the steps and stops at awaitingApproval', async () => {
    const { backend, events } = await start();
    await importAll(backend);
    const draft = await draftWithPhotos(backend, 3, '夕暮れ #helsinki');
    const job = await backend.invoke('enqueue_draft', { draftId: draft.id });
    expect(job).toMatchObject({ state: 'queued', itemCount: 3, stepsDone: 0, stepsTotal: 11 });

    await vi.advanceTimersByTimeAsync(STEP_MS * 30);
    await expect(latestJob(backend)).resolves.toMatchObject({
      state: 'awaitingApproval',
      stepsDone: 10,
      mediaId: null,
    });
    expect(jobStates(events)).toStrictEqual(
      new Set(['queued', 'rendering', 'staging', 'preparing', 'awaitingApproval']),
    );
  });

  it('publishes only after approve_publish', async () => {
    const { backend } = await start();
    await importAll(backend);
    const draft = await draftWithPhotos(backend, 3);
    const job = await backend.invoke('enqueue_draft', { draftId: draft.id });
    await vi.advanceTimersByTimeAsync(STEP_MS * 30);

    await backend.invoke('approve_publish', { jobId: job.id });
    await vi.advanceTimersByTimeAsync(STEP_MS * 2);
    const published = await latestJob(backend);
    expect(published).toMatchObject({ state: 'published', stepsDone: 11 });
    expect(published.permalink).toMatch(/^https:\/\/www\.instagram\.com\/p\//u);
  });

  it('rejects approving a job that is not waiting for approval', async () => {
    const { backend } = await start();
    await importAll(backend);
    const draft = await draftWithPhotos(backend, 2);
    const job = await backend.invoke('enqueue_draft', { draftId: draft.id });
    await expect(backend.invoke('approve_publish', { jobId: job.id })).rejects.toMatchObject({
      kind: 'conflict',
    });
  });

  it('refuses to enqueue a draft with validation issues', async () => {
    const { backend } = await start();
    await importAll(backend);
    const draft = await draftWithPhotos(backend, 11, '#a '.repeat(31));
    expect(draft.issues.map((issue) => issue.kind)).toStrictEqual([
      'tooManyItems',
      'tooManyHashtags',
    ]);
    const attempt = backend.invoke('enqueue_draft', { draftId: draft.id });
    await expect(attempt).rejects.toBeInstanceOf(BackendError);
    await expect(attempt).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('lets a failed job be retried and cancels in-flight work', async () => {
    const { backend } = await start();
    await importAll(backend);
    const draft = await draftWithPhotos(backend, 2, 'retry me #fail');
    const job = await backend.invoke('enqueue_draft', { draftId: draft.id });
    await vi.advanceTimersByTimeAsync(STEP_MS * 10);
    await expect(latestJob(backend)).resolves.toMatchObject({ state: 'failed' });

    await expect(backend.invoke('retry_job', { jobId: job.id })).resolves.toMatchObject({
      state: 'queued',
      attemptCount: 2,
    });
    await expect(backend.invoke('cancel_job', { jobId: job.id })).resolves.toMatchObject({
      state: 'cancelled',
    });
  });

  it('parks an unknown publish outcome in needsReview until the user resolves it', async () => {
    const { backend } = await start();
    await importAll(backend);
    const draft = await draftWithPhotos(backend, 2, 'timeout #unknown');
    const job = await backend.invoke('enqueue_draft', { draftId: draft.id });
    await vi.advanceTimersByTimeAsync(STEP_MS * 20);
    await backend.invoke('approve_publish', { jobId: job.id });
    await vi.advanceTimersByTimeAsync(STEP_MS * 20);
    await expect(latestJob(backend)).resolves.toMatchObject({ state: 'needsReview' });

    const resolution = { kind: 'wasPublished', mediaId: '42' } as const;
    await expect(
      backend.invoke('resolve_review', { jobId: job.id, resolution }),
    ).resolves.toMatchObject({ state: 'published', mediaId: '42' });
  });
});

describe('fake backend groups', () => {
  it('merges two groups into the first', async () => {
    const { backend } = await start();
    await importAll(backend);
    const [first, second] = await backend.invoke('list_groups');
    const left = required(first);
    const right = required(second);
    const merged = await backend.invoke('merge_groups', { groupIds: [left.id, right.id] });
    expect(merged).toBe(left.id);
    await expect(
      backend.invoke('list_photos', { filter: { groupId: merged } }),
    ).resolves.toHaveLength(left.photoCount + right.photoCount);
  });

  it('splits a group at a photo and moves photos into a new group', async () => {
    const { backend } = await start();
    await importAll(backend);
    const [group] = await backend.invoke('list_groups');
    const { id, photoCount } = required(group);
    const members = await backend.invoke('list_photos', { filter: { groupId: id } });
    const splitAt = required(members[3]);
    const tail = await backend.invoke('split_group', { groupId: id, atPhotoId: splitAt.id });
    await expect(
      backend.invoke('list_photos', { filter: { groupId: tail } }),
    ).resolves.toHaveLength(photoCount - 3);

    const moved = await backend.invoke('move_photos', { photoIds: [splitAt.id], target: null });
    await expect(
      backend.invoke('list_photos', { filter: { groupId: moved } }),
    ).resolves.toHaveLength(1);
  });
});
