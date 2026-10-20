import type { JobState } from '../../bindings/JobState';
import type { JobSummary } from '../../bindings/JobSummary';

/** Captions containing these tags drive the failure paths, for demos and tests. */
export const FAIL_TAG = '#fail';
export const UNKNOWN_OUTCOME_TAG = '#unknown';

export const ACTIVE_STATES: ReadonlySet<JobState> = new Set<JobState>([
  'queued',
  'rendering',
  'staging',
  'preparing',
  'awaitingApproval',
  'approved',
  'publishing',
  'needsReview',
]);

/** States the worker advances on its own; the rest wait for the user. */
export const WORKING_STATES: ReadonlySet<JobState> = new Set<JobState>([
  'queued',
  'rendering',
  'staging',
  'preparing',
  'approved',
  'publishing',
]);

export const CANCELLABLE_STATES: ReadonlySet<JobState> = new Set<JobState>([
  'queued',
  'rendering',
  'staging',
  'preparing',
  'awaitingApproval',
  'approved',
  'failed',
]);

/** States whose items have all been rendered. */
export const RENDERED_STATES: ReadonlySet<JobState> = new Set<JobState>([
  'staging',
  'preparing',
  'awaitingApproval',
  'needsReview',
  'published',
]);

/** Render, stage and create a container per item, then the carousel container. */
export function stepsBeforeApproval(itemCount: number): number {
  return itemCount * 3 + 1;
}

function stateAfterStep(stepsDone: number, itemCount: number): JobState {
  if (stepsDone < itemCount) {
    return 'rendering';
  }
  if (stepsDone < itemCount * 2) {
    return 'staging';
  }
  return stepsDone < stepsBeforeApproval(itemCount) ? 'preparing' : 'awaitingApproval';
}

/** One worker tick for a job in a working state; `render` makes the file for item `index`. */
export function advance(job: JobSummary, render: (index: number) => string): void {
  if (job.state === 'approved') {
    job.state = 'publishing';
    return;
  }
  if (job.state === 'publishing') {
    if (job.caption.includes(UNKNOWN_OUTCOME_TAG)) {
      job.state = 'needsReview';
      job.lastError = 'media_publish がタイムアウトしました。公開されたか不明です。';
      return;
    }
    job.state = 'published';
    job.stepsDone = job.stepsTotal;
    job.mediaId = `1789${String(job.id).padStart(11, '0')}`;
    job.permalink = `https://www.instagram.com/p/MOCK${job.id}x${job.attemptCount}/`;
    return;
  }
  if (job.state === 'staging' && job.caption.includes(FAIL_TAG) && job.attemptCount === 1) {
    job.state = 'failed';
    job.lastError = 'ステージング用ストレージへの転送に失敗しました（HTTP 503）。';
    return;
  }
  if (job.state === 'rendering') {
    job.renderedPaths.push(render(job.renderedPaths.length));
  }
  if (job.state !== 'queued') {
    job.stepsDone += 1;
  }
  job.state = stateAfterStep(job.stepsDone, job.itemCount);
}
