import type { JobState } from '../bindings/JobState';

export type JobTone = 'working' | 'waiting' | 'done' | 'problem' | 'idle';

export interface JobStateInfo {
  /** Label from the spec's queue panel vocabulary. */
  label: string;
  tone: JobTone;
  cancellable: boolean;
  retryable: boolean;
}

/** One row per backend `JobState`; the queue panel reads everything from here. */
export const JOB_STATE: Record<JobState, JobStateInfo> = {
  queued: { label: '待機中', tone: 'idle', cancellable: true, retryable: false },
  rendering: { label: '書き出し中', tone: 'working', cancellable: true, retryable: false },
  staging: { label: '転送中', tone: 'working', cancellable: true, retryable: false },
  preparing: { label: 'メディア準備中', tone: 'working', cancellable: true, retryable: false },
  awaitingApproval: { label: '公開待ち', tone: 'waiting', cancellable: true, retryable: false },
  approved: { label: '公開順番待ち', tone: 'working', cancellable: true, retryable: false },
  publishing: { label: '公開処理中', tone: 'working', cancellable: false, retryable: false },
  published: { label: '公開済み', tone: 'done', cancellable: false, retryable: false },
  failed: { label: '失敗', tone: 'problem', cancellable: true, retryable: true },
  needsReview: { label: '要確認', tone: 'problem', cancellable: false, retryable: false },
  cancelled: { label: '取り消し済み', tone: 'idle', cancellable: false, retryable: false },
};

const FINISHED: ReadonlySet<JobState> = new Set<JobState>(['published', 'cancelled']);

export function isFinished(state: JobState): boolean {
  return FINISHED.has(state);
}
