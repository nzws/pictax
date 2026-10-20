import { useState } from 'react';

import { useBackend } from '../../app/backend-context';
import { SHORTCUTS, shortcutHint, useShortcuts } from '../../app/shortcuts';
import { useApp } from '../../app/store';
import type { ReturnRoute } from '../../app/store';
import { useBackendQuery } from '../../app/use-backend-query';
import type { PhotoId } from '../../bindings/PhotoId';
import type { Size } from '../../lib/geometry';
import { Button } from '../../ui/button';
import { usePreviewPath } from '../compare/use-preview-path';
import { EditPanel } from './edit-panel';
import { PreviewStage } from './preview-stage';
import { useAutoStraighten } from './use-auto-straighten';
import { useRecipeEditor } from './use-recipe-editor';

/** Non-destructive editor: canvas preview on the left, controls on the right. */
export function EditorView({
  photoId,
  back,
}: {
  photoId: PhotoId;
  back: ReturnRoute;
}): React.JSX.Element {
  const backend = useBackend();
  const navigate = useApp((state) => state.navigate);
  const editor = useRecipeEditor(photoId);
  const autoStraighten = useAutoStraighten(photoId, editor);
  const previewPath = usePreviewPath(photoId);
  const photo = useBackendQuery(
    `photo:${photoId}`,
    () => backend.invoke('get_photo', { photoId }),
    [],
  );
  const summary = photo.data?.summary;
  const [before, setBefore] = useState(false);
  const [gridPinned, setGridPinned] = useState(false);
  const [straightening, setStraightening] = useState(false);
  const source: Size = { width: summary?.width ?? 3, height: summary?.height ?? 2 };
  const { history } = editor;

  useShortcuts('editor', {
    showOriginal: ({ down }) => setBefore(down),
    undo: () => editor.undo(),
    redo: () => editor.redo(),
    back: () => navigate(back),
    grid: () => setGridPinned((pinned) => !pinned),
    autoStraighten: () => autoStraighten.run(),
  });

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_300px]">
      <section aria-label="プレビュー" className="bg-surround flex min-h-0 flex-col">
        <div className="border-line flex h-11 shrink-0 items-center gap-2 border-b px-3">
          <Button
            tone="quiet"
            icon="chevronLeft"
            shortcut={SHORTCUTS.editor.keys.back}
            onClick={() => navigate(back)}
          >
            戻る
          </Button>
          <h1 className="min-w-0 flex-1 truncate text-[13px] font-semibold">
            {summary?.fileName ?? ''}
          </h1>
          <span className="text-2xs text-ink-3 hidden lg:inline">
            {shortcutHint([SHORTCUTS.editor.keys.showOriginal])}
          </span>
          <Button
            tone="quiet"
            icon="grid"
            aria-pressed={gridPinned}
            shortcut={SHORTCUTS.editor.keys.grid}
            className="aria-pressed:text-ink aria-pressed:bg-white/10"
            onClick={() => setGridPinned((pinned) => !pinned)}
          >
            グリッド
          </Button>
          <Button
            tone="quiet"
            icon="undo"
            aria-label="取り消す"
            shortcut={SHORTCUTS.editor.keys.undo}
            disabled={history.past.length === 0 && history.pending === null}
            onClick={() => editor.undo()}
          />
          <Button
            tone="quiet"
            icon="redo"
            aria-label="やり直す"
            shortcut={SHORTCUTS.editor.keys.redo}
            disabled={history.future.length === 0}
            onClick={() => editor.redo()}
          />
        </div>
        <div className="min-h-0 flex-1">
          <PreviewStage
            url={previewPath === null ? null : backend.fileUrl(previewPath)}
            recipe={editor.recipe}
            showOriginal={before}
            guide={straightening || gridPinned || autoStraighten.levelled ? 'fine' : null}
            onCropPreview={(crop) => editor.preview({ ...editor.recipe, crop })}
            onCropCommit={() => editor.commit()}
          />
        </div>
      </section>
      <EditPanel
        editor={editor}
        source={source}
        autoStraighten={autoStraighten}
        onStraightening={setStraightening}
      />
    </div>
  );
}
