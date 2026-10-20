import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { attempt, useBackend } from '../../app/backend-context';
import { useApp } from '../../app/store';
import { useBackendQuery } from '../../app/use-backend-query';
import type { Aspect } from '../../bindings/Aspect';
import type { Draft } from '../../bindings/Draft';
import type { DraftId } from '../../bindings/DraftId';
import type { DraftPatch } from '../../bindings/DraftPatch';
import type { PhotoId } from '../../bindings/PhotoId';
import { draftIssues } from '../../lib/caption';
import { JOB_STATE } from '../../lib/job-state';
import { Button } from '../../ui/button';
import { Segmented } from '../../ui/segmented';
import { ConfirmDialog } from '../../ui/sheet';
import { CaptionField, IssueList } from './caption-field';
import { CarouselPreview } from './carousel-preview';
import { SortableItems } from './sortable-items';

const SAVE_DELAY_MS = 500;

const ASPECT_OPTIONS = [
  { value: 'portrait', label: '4:5', title: '4:5（縦長）' },
  { value: 'square', label: '1:1', title: '1:1（正方形）' },
  { value: 'landscape', label: '1.91:1', title: '1.91:1（横長）' },
] as const;

/** Text fields typed locally and saved after a pause; `flush` saves now. */
function useDraftText(draft: Draft): {
  title: string;
  caption: string;
  changeTitle: (title: string) => void;
  changeCaption: (caption: string) => void;
  flush: () => Promise<void>;
} {
  const backend = useBackend();
  const [title, setTitle] = useState(draft.title);
  const [caption, setCaption] = useState(draft.caption);
  const pending = useRef<DraftPatch>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftId = draft.id;

  const flush = useCallback(async (): Promise<void> => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const patch = pending.current;
    pending.current = {};
    if (Object.keys(patch).length > 0) {
      await attempt(backend.invoke('update_draft', { draftId, patch }));
    }
  }, [backend, draftId]);

  useEffect(
    () => () => {
      void flush();
    },
    [flush],
  );

  const queue = (patch: DraftPatch): void => {
    pending.current = { ...pending.current, ...patch };
    if (timer.current !== null) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => {
      void flush();
    }, SAVE_DELAY_MS);
  };

  return {
    title,
    caption,
    changeTitle: (next) => {
      setTitle(next);
      queue({ title: next });
    },
    changeCaption: (next) => {
      setCaption(next);
      queue({ caption: next });
    },
    flush,
  };
}

function Composer({ draft }: { draft: Draft }): React.JSX.Element {
  const backend = useBackend();
  const navigate = useApp((state) => state.navigate);
  const setQueueOpen = useApp((state) => state.setQueueOpen);
  const job = useApp((state) => state.jobs.find((candidate) => candidate.id === draft.activeJobId));
  const text = useDraftText(draft);
  const [items, setItems] = useState<readonly PhotoId[]>(draft.photoIds);
  const [aspect, setAspect] = useState<Aspect>(draft.aspect);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const photosQuery = useBackendQuery(
    'photos:all',
    () => backend.invoke('list_photos', { filter: {} }),
    ['photosChanged'],
  );
  const photos = useMemo(
    () => new Map((photosQuery.data ?? []).map((photo) => [photo.id, photo])),
    [photosQuery.data],
  );
  const unavailable = new Set(
    draft.issues.flatMap((issue) => (issue.kind === 'photoUnavailable' ? [issue.photoId] : [])),
  );
  const issues = draftIssues(text.caption, items, (id) => !unavailable.has(id));
  const locked = job !== undefined;

  const saveItems = (next: readonly PhotoId[]): void => {
    setItems(next);
    void attempt(backend.invoke('set_draft_items', { draftId: draft.id, photoIds: [...next] }));
  };

  const remove = async (): Promise<void> => {
    const result = await attempt(backend.invoke('delete_draft', { draftId: draft.id }));
    if (result !== undefined) {
      navigate({ kind: 'library' });
    }
  };

  const enqueue = async (): Promise<void> => {
    setBusy(true);
    await text.flush();
    const queued = await attempt(backend.invoke('enqueue_draft', { draftId: draft.id }));
    setBusy(false);
    if (queued !== undefined) {
      toast.success('投稿キューに追加しました。準備ができたら公開を確認します。');
      setQueueOpen(true);
    }
  };

  return (
    <div className="bg-surround flex h-full min-h-0 flex-col">
      <div className="border-line flex h-11 shrink-0 items-center gap-3 border-b px-3">
        <Button tone="quiet" icon="chevronLeft" onClick={() => navigate({ kind: 'library' })}>
          ライブラリ
        </Button>
        <label className="flex min-w-0 flex-1 items-center">
          <span className="sr-only">下書きのタイトル</span>
          <input
            value={text.title}
            disabled={locked}
            maxLength={120}
            onChange={(event) => text.changeTitle(event.target.value)}
            className="hover:border-line focus:border-accent focus:bg-well h-7 w-full max-w-2xl rounded-md border border-transparent bg-transparent px-2 text-[14px] font-semibold tracking-[-0.01em] outline-none"
          />
        </label>
        <Button tone="quiet" icon="trash" disabled={locked} onClick={() => setConfirmDelete(true)}>
          削除
        </Button>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[300px_minmax(0,1fr)_360px]">
        <section
          aria-label="写真の順番"
          className="border-line bg-chrome flex min-h-0 flex-col border-r"
        >
          <div className="flex h-10 shrink-0 items-center justify-between px-3">
            <h2 className="text-ink-2 text-[12px] font-semibold">写真 {items.length}枚</h2>
            <span className="text-2xs text-ink-3">1枚目がカバー</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-4">
            <SortableItems
              ids={items}
              photos={photos}
              onReorder={saveItems}
              onRemove={(id) => saveItems(items.filter((other) => other !== id))}
            />
          </div>
        </section>
        <section
          aria-label="プレビュー"
          className="grid min-h-0 place-items-center overflow-y-auto p-8"
        >
          <CarouselPreview
            ids={items}
            photos={photos}
            aspect={aspect}
            caption={text.caption}
            title={text.title}
          />
        </section>
        <section
          aria-label="投稿の設定"
          className="border-line bg-chrome flex min-h-0 flex-col gap-5 overflow-y-auto border-l p-4"
        >
          <div>
            <h2 className="text-ink-2 mb-1.5 text-[12px] font-semibold">縦横比（全写真に適用）</h2>
            <Segmented<Aspect>
              label="縦横比"
              options={ASPECT_OPTIONS}
              value={aspect}
              onChange={(next) => {
                setAspect(next);
                void attempt(
                  backend.invoke('update_draft', { draftId: draft.id, patch: { aspect: next } }),
                );
              }}
            />
          </div>
          <CaptionField
            caption={text.caption}
            onChange={(next) => text.changeCaption(next)}
            disabled={locked}
          />
          <IssueList issues={issues} />
          <div className="mt-auto flex flex-col gap-2">
            {job === undefined ? (
              <Button
                tone="primary"
                icon="send"
                className="h-9 text-[13px]"
                disabled={issues.length > 0 || busy}
                onClick={() => {
                  void enqueue();
                }}
              >
                投稿キューへ
              </Button>
            ) : (
              <Button className="h-9" icon="queue" onClick={() => setQueueOpen(true)}>
                投稿キューで確認（{JOB_STATE[job.state].label}）
              </Button>
            )}
            <p className="text-2xs text-ink-3 leading-relaxed">
              書き出しと転送はバックグラウンドで進みます。公開は準備が終わったあと、キューで確認してから行います。
            </p>
          </div>
        </section>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="下書きを削除しますか？"
        description={`「${text.title}」を削除します。写真と編集内容はライブラリに残ります。`}
        confirmLabel="削除"
        onConfirm={() => {
          setConfirmDelete(false);
          void remove();
        }}
      />
    </div>
  );
}

export function ComposerView({ draftId }: { draftId: DraftId }): React.JSX.Element {
  const draft = useApp((state) => state.drafts.find((candidate) => candidate.id === draftId));
  if (draft === undefined) {
    return (
      <div className="bg-surround text-ink-3 grid h-full place-items-center text-[12.5px]">
        下書きを読み込んでいます
      </div>
    );
  }
  return <Composer key={draft.id} draft={draft} />;
}
