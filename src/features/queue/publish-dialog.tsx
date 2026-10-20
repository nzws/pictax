import { useState } from 'react';

import type { JobSummary } from '../../bindings/JobSummary';
import { ConfirmDialog } from '../../ui/sheet';
import { JobCover } from './job-cover';

const PUBLISHER_LABEL = { mock: 'モック（実際には投稿しません）', instagram: 'Instagram' } as const;

/**
 * The only path to `approve_publish`. Shows what will go out (cover, count, caption) and
 * proceeds only on the confirm button; Escape and Cancel back out.
 */
export function PublishDialog({
  job,
  open,
  onOpenChange,
  onConfirm,
}: {
  job: JobSummary;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const confirm = async (): Promise<void> => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="この内容で公開しますか？"
      description="公開すると取り消せません。内容を確認してください。"
      confirmLabel="公開する"
      busy={busy}
      onConfirm={() => {
        void confirm();
      }}
    >
      <div className="flex gap-3.5">
        <JobCover job={job} className="size-24 shrink-0 rounded-md" />
        <dl className="grid min-w-0 flex-1 grid-cols-[64px_1fr] content-start gap-x-2 gap-y-1 text-[12px]">
          <dt className="text-ink-3">タイトル</dt>
          <dd className="truncate">{job.title}</dd>
          <dt className="text-ink-3">枚数</dt>
          <dd className="tabular">{job.itemCount}枚（1枚目がカバー）</dd>
          <dt className="text-ink-3">投稿先</dt>
          <dd>{PUBLISHER_LABEL[job.publisher]}</dd>
        </dl>
      </div>
      <div className="mt-3.5">
        <div className="text-ink-3 mb-1 text-[12px]">キャプション</div>
        <p className="border-line bg-well max-h-40 overflow-y-auto rounded-md border px-3 py-2 text-[12.5px] leading-relaxed break-words whitespace-pre-wrap">
          {job.caption.length === 0 ? <span className="text-ink-3">（なし）</span> : job.caption}
        </p>
      </div>
    </ConfirmDialog>
  );
}
