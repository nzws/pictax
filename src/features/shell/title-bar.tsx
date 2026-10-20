import { useApp } from '../../app/store';
import type { Route } from '../../app/store';
import { formatCount } from '../../lib/format';
import { Button } from '../../ui/button';
import { HelpMenu } from '../help/help-menu';

function useCrumb(route: Route): string | null {
  const groups = useApp((state) => state.groups);
  const drafts = useApp((state) => state.drafts);
  switch (route.kind) {
    case 'library': {
      return null;
    }
    case 'compare': {
      return groups.find((group) => group.id === route.groupId)?.name ?? '比較';
    }
    case 'editor': {
      return '編集';
    }
    case 'composer': {
      return drafts.find((draft) => draft.id === route.draftId)?.title ?? '下書き';
    }
    default: {
      return null;
    }
  }
}

function ImportStatus(): React.JSX.Element | null {
  const imports = useApp((state) => state.imports);
  const running = Object.values(imports).filter((progress) => !progress.done);
  if (running.length === 0) {
    return null;
  }
  const processed = running.reduce((sum, progress) => sum + progress.processed, 0);
  const discovered = running.reduce((sum, progress) => sum + progress.discovered, 0);
  const failed = running.reduce((sum, progress) => sum + progress.failed, 0);
  const ratio = discovered === 0 ? 0 : processed / discovered;
  return (
    <output
      aria-label={`写真を読み込み中 ${processed} / ${discovered}`}
      className="text-2xs text-ink-2 flex items-center gap-2.5"
    >
      <span>読み込み中</span>
      <span className="relative h-[3px] w-28 overflow-hidden rounded-full bg-white/10">
        <span
          className="bg-accent absolute inset-y-0 left-0 w-full origin-left rounded-full transition-transform duration-300 ease-out"
          style={{ transform: `scaleX(${ratio})` }}
        />
      </span>
      <span className="tabular">
        {formatCount(processed)} / {formatCount(discovered)}
      </span>
      {failed > 0 ? <span className="tabular text-reject">失敗 {failed}</span> : null}
    </output>
  );
}

/**
 * The unified title bar. The window draws the traffic lights over its left edge, so content
 * starts after them; empty space is a drag handle for the window.
 */
export function TitleBar(): React.JSX.Element {
  const route = useApp((state) => state.route);
  const navigate = useApp((state) => state.navigate);
  const setSettingsOpen = useApp((state) => state.setSettingsOpen);
  const crumb = useCrumb(route);
  return (
    <header
      data-tauri-drag-region
      className="border-line bg-well flex h-10 shrink-0 items-center gap-3 border-b pr-2 pl-[84px]"
    >
      <nav aria-label="現在の場所" className="flex min-w-0 items-center gap-1.5 text-[12.5px]">
        <button
          type="button"
          onClick={() => navigate({ kind: 'library' })}
          aria-current={route.kind === 'library' ? 'page' : undefined}
          className="text-ink rounded px-1.5 py-0.5 font-semibold tracking-[-0.01em] transition-colors duration-100 hover:bg-white/6"
        >
          pictax
        </button>
        {crumb === null ? null : (
          <>
            <span aria-hidden="true" className="text-ink-3">
              /
            </span>
            <span aria-current="page" className="text-ink-2 truncate">
              {crumb}
            </span>
          </>
        )}
      </nav>
      <div data-tauri-drag-region className="h-full flex-1" />
      <ImportStatus />
      <div className="flex items-center gap-0.5">
        <HelpMenu />
        <Button
          tone="quiet"
          icon="settings"
          aria-label="設定"
          title="設定"
          onClick={() => setSettingsOpen(true)}
        />
      </div>
    </header>
  );
}
