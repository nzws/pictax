import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { attempt, useBackend } from '../../app/backend-context';
import { useApp } from '../../app/store';
import { useBackendQuery } from '../../app/use-backend-query';
import type { Aspect } from '../../bindings/Aspect';
import type { Draft } from '../../bindings/Draft';
import type { DraftId } from '../../bindings/DraftId';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import { TITLE_MAX_CHARS, draftIssues, titleError } from '../../lib/caption';
import { JOB_STATE } from '../../lib/job-state';
import { Button } from '../../ui/button';
import { Segmented } from '../../ui/segmented';
import { ConfirmDialog } from '../../ui/sheet';
import { CaptionField, IssueList } from './caption-field';
import { CarouselPreview } from './carousel-preview';
import { LocationField } from './location-field';
import { SortableItems } from './sortable-items';
import { useDraftLocation } from './use-draft-location';
import { useDraftWriter } from './use-draft-writer';

const ASPECT_OPTIONS = [
  { value: 'portrait', label: '4:5', title: '4:5（縦長）' },
  { value: 'square', label: '1:1', title: '1:1（正方形）' },
  { value: 'landscape', label: '1.91:1', title: '1.91:1（横長）' },
] as const;

/** The draft title, editable in place; an invalid title shows why and is not saved. */
function TitleField({
  title,
  locked,
  onChange,
  onSave,
}: {
  title: string;
  locked: boolean;
  onChange: (title: string) => void;
  /** Receives each valid title, trimmed as the backend stores it. */
  onSave: (title: string) => void;
}): React.JSX.Element {
  const issue = titleError(title);
  return (
    <label className="flex min-w-0 flex-1 items-center gap-2">
      <span className="sr-only">下書きのタイトル</span>
      <input
        value={title}
        disabled={locked}
        maxLength={TITLE_MAX_CHARS}
        aria-invalid={issue !== null}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next);
          if (titleError(next) === null) {
            onSave(next.trim());
          }
        }}
        className="hover:border-line focus:border-accent focus:bg-well aria-invalid:border-reject/60 h-7 w-full max-w-2xl rounded-md border border-transparent bg-transparent px-2 text-[14px] font-semibold tracking-[-0.01em] outline-none"
      />
      {issue === null ? null : (
        <span role="alert" className="text-reject text-2xs shrink-0">
          {issue}
        </span>
      )}
    </label>
  );
}

/**
 * Opens a draft photo in the editor, framed for the post, with Escape returning here. The draft
 * is saved and the store refreshed first, since the composer rebuilds from the store on return.
 */
function useOpenEditor(
  draftId: DraftId,
  flush: () => Promise<boolean>,
): (photoId: PhotoId, aspect: Aspect) => Promise<void> {
  const backend = useBackend();
  const navigate = useApp((state) => state.navigate);
  const setLists = useApp((state) => state.setLists);
  return async (photoId, aspect) => {
    if (!(await flush())) {
      toast.error('下書きの保存に失敗したため、編集を開けませんでした');
      return;
    }
    const drafts = await attempt(backend.invoke('list_drafts'));
    if (drafts === undefined) {
      return;
    }
    setLists({ drafts });
    navigate({
      kind: 'editor',
      photoId,
      back: { kind: 'composer', draftId },
      postAspect: aspect,
    });
  };
}

/** Every library photo by id, for the item list and preview. */
function usePhotoMap(): ReadonlyMap<PhotoId, PhotoSummary> {
  const backend = useBackend();
  const query = useBackendQuery('photos:all', () => backend.invoke('list_photos', { filter: {} }), [
    'photosChanged',
  ]);
  return useMemo(() => new Map((query.data ?? []).map((photo) => [photo.id, photo])), [query.data]);
}

function Composer({ draft }: { draft: Draft }): React.JSX.Element {
  const backend = useBackend();
  const navigate = useApp((state) => state.navigate);
  const setQueueOpen = useApp((state) => state.setQueueOpen);
  const job = useApp((state) => state.jobs.find((candidate) => candidate.id === draft.activeJobId));
  const writer = useDraftWriter(draft.id);
  const openEditor = useOpenEditor(draft.id, writer.flush);
  const [title, setTitle] = useState(draft.title);
  const [caption, setCaption] = useState(draft.caption);
  const [items, setItems] = useState<readonly PhotoId[]>(draft.photoIds);
  const [aspect, setAspect] = useState<Aspect>(draft.aspect);
  const place = useDraftLocation(draft);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const photos = usePhotoMap();
  const unavailable = new Set(
    draft.issues.flatMap((issue) => (issue.kind === 'photoUnavailable' ? [issue.photoId] : [])),
  );
  const issues = draftIssues(caption, items, (id) => !unavailable.has(id));
  const titleIssue = titleError(title);
  const locked = job !== undefined;

  const saveItems = (next: readonly PhotoId[]): void => {
    setItems(next);
    writer.change({ items: next }, 'now');
  };

  const remove = async (): Promise<void> => {
    const result = await attempt(backend.invoke('delete_draft', { draftId: draft.id }));
    if (result !== undefined) {
      navigate({ kind: 'library' });
    }
  };

  const enqueue = async (): Promise<void> => {
    setBusy(true);
    await place.settled();
    if (!(await writer.flush())) {
      setBusy(false);
      toast.error('下書きの保存に失敗したため、投稿キューへの追加を中止しました');
      return;
    }
    const queued = await attempt(backend.invoke('enqueue_draft', { draftId: draft.id }));
    setBusy(false);
    if (queued !== undefined) {
      toast.success('投稿キューに追加しました');
      setQueueOpen(true);
    }
  };

  return (
    <div className="bg-surround flex h-full min-h-0 flex-col">
      <div className="border-line flex h-11 shrink-0 items-center gap-3 border-b px-3">
        <Button tone="quiet" icon="chevronLeft" onClick={() => navigate({ kind: 'library' })}>
          ライブラリ
        </Button>
        <TitleField
          title={title}
          locked={locked}
          onChange={setTitle}
          onSave={(next) => writer.change({ patch: { title: next } }, 'later')}
        />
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
              onEdit={(photoId) => void openEditor(photoId, aspect)}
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
            caption={caption}
            title={title}
            location={place.location?.name ?? null}
          />
        </section>
        <section
          aria-label="投稿の設定"
          className="border-line bg-chrome flex min-h-0 flex-col gap-5 overflow-y-auto border-l p-4"
        >
          <div>
            <h2 className="text-ink-2 mb-1.5 text-[12px] font-semibold">縦横比（全写真共通）</h2>
            <Segmented<Aspect>
              label="縦横比"
              options={ASPECT_OPTIONS}
              value={aspect}
              onChange={(next) => {
                setAspect(next);
                writer.change({ patch: { aspect: next } }, 'now');
              }}
            />
          </div>
          <CaptionField
            draftId={draft.id}
            caption={caption}
            onChange={(next) => {
              setCaption(next);
              writer.change({ patch: { caption: next } }, 'later');
            }}
            disabled={locked}
          />
          <LocationField
            location={place.location}
            disabled={locked}
            onChoose={(id) => place.choose(id)}
          />
          <IssueList issues={issues} />
          <div className="mt-auto flex flex-col gap-2">
            {job === undefined ? (
              <Button
                tone="primary"
                icon="send"
                className="h-9 text-[13px]"
                disabled={issues.length > 0 || titleIssue !== null || busy}
                onClick={() => {
                  void enqueue();
                }}
              >
                投稿キューへ
              </Button>
            ) : (
              <Button className="h-9" icon="queue" onClick={() => setQueueOpen(true)}>
                投稿キューを表示（{JOB_STATE[job.state].label}）
              </Button>
            )}
          </div>
        </section>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="下書きを削除しますか？"
        description={`「${title}」を削除します。写真と編集内容は削除されません。`}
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
        読み込み中
      </div>
    );
  }
  return <Composer key={draft.id} draft={draft} />;
}
