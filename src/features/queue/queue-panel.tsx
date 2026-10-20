import { clsx } from 'clsx';
import { useState } from 'react';
import { toast } from 'sonner';

import { attempt, useBackend } from '../../app/backend-context';
import { useApp } from '../../app/store';
import type { JobState } from '../../bindings/JobState';
import type { JobSummary } from '../../bindings/JobSummary';
import { formatDateTime } from '../../lib/format';
import { JOB_STATE, isFinished } from '../../lib/job-state';
import type { JobTone } from '../../lib/job-state';
import { Button } from '../../ui/button';
import { Icon } from '../../ui/icon';
import { JobCover } from './job-cover';
import { PublishDialog } from './publish-dialog';

const TONE_BADGE: Record<JobTone, string> = {
  working: 'bg-white/8 text-ink',
  waiting: 'bg-accent text-accent-ink',
  done: 'bg-ok/15 text-ok',
  problem: 'bg-reject/18 text-reject',
  idle: 'bg-white/6 text-ink-2',
};

const TONE_BAR: Record<JobTone, string> = {
  working: 'bg-ink-2',
  waiting: 'bg-accent',
  done: 'bg-ok',
  problem: 'bg-reject',
  idle: 'bg-ink-3',
};

function StateBadge({ state }: { state: JobState }): React.JSX.Element {
  const info = JOB_STATE[state];
  return (
    <span
      className={clsx(
        'shrink-0 rounded px-1.5 text-2xs leading-5 font-semibold',
        TONE_BADGE[info.tone],
      )}
    >
      {info.label}
    </span>
  );
}

/** Fires a job command; a toast reports failure, or success when there is news to tell. */
function run(action: Promise<JobSummary>, done?: string): void {
  const go = async (): Promise<void> => {
    const result = await attempt(action);
    if (result !== undefined && done !== undefined) {
      toast.success(done);
    }
  };
  void go();
}

function JobRow({ job }: { job: JobSummary }): React.JSX.Element {
  const backend = useBackend();
  const [confirming, setConfirming] = useState(false);
  const info = JOB_STATE[job.state];
  const ratio = job.stepsTotal === 0 ? 0 : job.stepsDone / job.stepsTotal;
  return (
    <li className="border-line flex gap-3 border-b px-4 py-3 last:border-b-0">
      <JobCover job={job} className="size-12 shrink-0 rounded-[3px]" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <StateBadge state={job.state} />
          <span className="truncate text-[12.5px] font-semibold">{job.title}</span>
          <span className="tabular text-2xs text-ink-3 shrink-0">{job.itemCount}枚</span>
          {job.attemptCount > 1 ? (
            <span className="tabular text-2xs text-ink-3 shrink-0">{job.attemptCount}回目</span>
          ) : null}
          <span className="tabular text-2xs text-ink-3 ml-auto shrink-0">
            {formatDateTime(job.createdAt)}
          </span>
        </div>
        <progress
          aria-label={`${job.title}の進み具合`}
          max={job.stepsTotal}
          value={job.stepsDone}
          className="sr-only"
        />
        <div aria-hidden="true" className="mt-2 h-[3px] overflow-hidden rounded-full bg-white/8">
          <div
            className={clsx(
              'h-full w-full origin-left rounded-full transition-transform duration-300 ease-out',
              TONE_BAR[info.tone],
            )}
            style={{ transform: `scaleX(${ratio})` }}
          />
        </div>
        {job.lastError === null ? null : (
          <p className="text-reject mt-1.5 text-[12px] leading-relaxed [overflow-wrap:anywhere]">
            {job.lastError}
          </p>
        )}
        {job.state === 'needsReview' ? (
          <div className="border-reject/30 bg-reject/8 mt-2 rounded-md border px-3 py-2">
            <p className="text-[12px] font-semibold">公開されたか確認してください</p>
            <p className="text-2xs text-ink-2 mt-0.5 leading-relaxed">
              公開の結果が分からないため、自動では再投稿しません。Instagram
              のプロフィールを確認して選んでください。
            </p>
            <div className="mt-2 flex gap-1.5">
              <Button
                size="sm"
                onClick={() =>
                  run(
                    backend.invoke('resolve_review', {
                      jobId: job.id,
                      resolution: { kind: 'wasPublished' },
                    }),
                    '公開済みとして記録しました',
                  )
                }
              >
                公開されていた
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  run(
                    backend.invoke('resolve_review', {
                      jobId: job.id,
                      resolution: { kind: 'notPublished' },
                    }),
                    '未公開として記録しました。再試行できます。',
                  )
                }
              >
                公開されていなかった
              </Button>
            </div>
          </div>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {job.state === 'awaitingApproval' ? (
            <Button size="sm" tone="primary" icon="send" onClick={() => setConfirming(true)}>
              公開する
            </Button>
          ) : null}
          {info.retryable ? (
            <Button
              size="sm"
              icon="rotateCw"
              onClick={() => run(backend.invoke('retry_job', { jobId: job.id }))}
            >
              再試行
            </Button>
          ) : null}
          {info.cancellable ? (
            <Button
              size="sm"
              tone="quiet"
              onClick={() => run(backend.invoke('cancel_job', { jobId: job.id }), '取り消しました')}
            >
              取り消す
            </Button>
          ) : null}
          {job.state === 'published' && job.permalink !== null ? (
            <a
              href={job.permalink}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => {
                // The app window cannot navigate away; the post opens in the system browser.
                event.preventDefault();
                void attempt(backend.openExternal(event.currentTarget.href));
              }}
              className="text-2xs text-accent inline-flex h-6 items-center gap-1 rounded-md px-1.5 hover:bg-white/6"
            >
              <Icon name="external" size={13} />
              Instagram で見る
            </a>
          ) : null}
          {job.state === 'published' && job.mediaId !== null ? (
            <span className="tabular text-2xs text-ink-3">メディアID {job.mediaId}</span>
          ) : null}
        </div>
      </div>
      <PublishDialog
        job={job}
        open={confirming}
        onOpenChange={setConfirming}
        onConfirm={async () => {
          const approved = await attempt(backend.invoke('approve_publish', { jobId: job.id }));
          if (approved !== undefined) {
            setConfirming(false);
            toast.success('公開を始めました');
          }
        }}
      />
    </li>
  );
}

function Summary({ jobs }: { jobs: readonly JobSummary[] }): React.JSX.Element {
  const count = (tone: JobTone): number =>
    jobs.filter((job) => JOB_STATE[job.state].tone === tone).length;
  const working = count('working') + jobs.filter((job) => job.state === 'queued').length;
  const waiting = count('waiting');
  const problems = count('problem');
  if (working + waiting + problems === 0) {
    return (
      <span className="text-2xs text-ink-3">
        {jobs.length === 0 ? '投稿キューは空です' : 'すべて完了しています'}
      </span>
    );
  }
  return (
    <span className="text-2xs flex items-center gap-3">
      {working > 0 ? <span className="tabular text-ink-2">処理中 {working}</span> : null}
      {waiting > 0 ? (
        <span className="tabular text-accent flex items-center gap-1.5 font-semibold">
          <span className="bg-accent size-1.5 rounded-full" />
          公開待ち {waiting}
        </span>
      ) : null}
      {problems > 0 ? (
        <span className="tabular text-reject font-semibold">要対応 {problems}</span>
      ) : null}
    </span>
  );
}

/**
 * Always-visible publish queue. Collapsed it is a status bar; expanded it slides up over the
 * workspace without blocking it, so selecting and editing continue while jobs run.
 */
export function QueuePanel(): React.JSX.Element {
  const jobs = useApp((state) => state.jobs);
  const open = useApp((state) => state.queueOpen);
  const setOpen = useApp((state) => state.setQueueOpen);
  const active = jobs.filter((job) => !isFinished(job.state));
  const finished = jobs.filter((job) => isFinished(job.state));
  return (
    <div className="relative z-20 shrink-0">
      <section
        id="queue-panel"
        aria-label="投稿キュー"
        inert={!open}
        className={clsx(
          'material absolute right-0 bottom-full left-0 flex max-h-[min(420px,55vh)] flex-col border-t border-line-strong bg-chrome/88 shadow-[0_-16px_48px_rgb(0_0_0/0.35)] backdrop-blur-xl backdrop-saturate-150 transition-[translate,opacity] duration-300 ease-(--ease-drawer)',
          open
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none opacity-0 motion-safe:translate-y-4',
        )}
      >
        {jobs.length === 0 ? (
          <p className="text-ink-3 px-4 py-6 text-center text-[12px]">
            下書きを「投稿キューへ」追加すると、ここで書き出しから公開まで進みます。
          </p>
        ) : (
          <ul className="overflow-y-auto">
            {[...active, ...finished].map((job) => (
              <JobRow key={job.id} job={job} />
            ))}
          </ul>
        )}
      </section>
      <div className="border-line bg-well flex h-9 items-center gap-3 border-t px-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="queue-panel"
          onClick={() => setOpen(!open)}
          className="flex h-7 items-center gap-2 rounded-md px-2 text-[12px] font-semibold transition-colors duration-100 hover:bg-white/6"
        >
          <Icon name="queue" size={15} />
          投稿キュー
          <Icon
            name="chevronUp"
            size={13}
            className={clsx('text-ink-3 transition-transform duration-200', open && 'rotate-180')}
          />
        </button>
        <Summary jobs={jobs} />
      </div>
    </div>
  );
}
