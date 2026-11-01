import { useState } from 'react';

import { useBackend } from '../../app/backend-context';
import type { JobSummary } from '../../bindings/JobSummary';
import { ConfirmDialog } from '../../ui/sheet';
import { JobCover } from './job-cover';

const PUBLISHER_LABEL = { mock: 'モック（送信なし）', instagram: 'Instagram' } as const;

/** The job's frozen rendered files in carousel order: exactly the images that will be posted. */
function RenderedStrip({ job }: { job: JobSummary }): React.JSX.Element {
  const backend = useBackend();
  if (job.renderedPaths.length === 0) {
    return <JobCover job={job} className="size-24 rounded-md" />;
  }
  return (
    <ol
      aria-label="投稿する画像"
      className="-mx-5 flex snap-x [scrollbar-width:thin] gap-1.5 overflow-x-auto px-5 pb-1"
    >
      {job.renderedPaths.map((path, index) => (
        <li
          key={path}
          className="relative h-28 shrink-0 snap-start overflow-hidden rounded-[4px] bg-white/5"
        >
          <img
            src={backend.fileUrl(path)}
            alt={index === 0 ? 'カバー写真' : `${index + 1}枚目`}
            draggable={false}
            decoding="async"
            className="block h-full w-auto"
          />
          {index === 0 ? (
            <span className="text-2xs absolute bottom-1 left-1 rounded-sm bg-black/65 px-1 leading-4">
              カバー
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/**
 * The only path to `approve_publish`. Shows what will go out (the rendered images, count,
 * caption) and proceeds only on the confirm button; Escape and Cancel back out.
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
      description="公開後は取り消せません。"
      confirmLabel="公開する"
      busy={busy}
      onConfirm={() => {
        void confirm();
      }}
    >
      <RenderedStrip job={job} />
      <div className="mt-3.5">
        <dl className="grid min-w-0 grid-cols-[64px_1fr] content-start gap-x-2 gap-y-1 text-[12px]">
          <dt className="text-ink-3">タイトル</dt>
          <dd className="truncate">{job.title}</dd>
          <dt className="text-ink-3">枚数</dt>
          <dd className="tabular">{job.itemCount}枚</dd>
          <dt className="text-ink-3">場所</dt>
          <dd className="truncate">
            {job.locationName ?? <span className="text-ink-3">（なし）</span>}
          </dd>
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
