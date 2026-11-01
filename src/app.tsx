import { useMemo } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { Toaster } from 'sonner';

import type { Backend } from './api/backend';
import { BackendProvider } from './app/backend-context';
import { LiveLists } from './app/live-lists';
import { createAppStore, StoreContext, useApp } from './app/store';
import { ViewError } from './app/view-error';
import { CompareView } from './features/compare/compare-view';
import { ComposerView } from './features/composer/composer-view';
import { EditorView } from './features/editor/editor-view';
import { Guide } from './features/help/guide';
import { GlobalShortcuts } from './features/help/help-menu';
import { ShortcutSheet } from './features/help/shortcut-sheet';
import { LibraryView } from './features/library/library-view';
import { QueuePanel } from './features/queue/queue-panel';
import { SettingsDialog } from './features/settings/settings-dialog';
import { DevDataToggle } from './features/shell/dev-data-toggle';
import { TitleBar } from './features/shell/title-bar';
import { unreachable } from './lib/unreachable';

function CurrentView(): React.JSX.Element {
  const route = useApp((state) => state.route);
  switch (route.kind) {
    case 'library': {
      return <LibraryView />;
    }
    case 'compare': {
      return <CompareView key={route.groupId} groupId={route.groupId} photoId={route.photoId} />;
    }
    case 'editor': {
      return (
        <EditorView
          key={route.photoId}
          photoId={route.photoId}
          back={route.back}
          postAspect={route.postAspect ?? null}
        />
      );
    }
    case 'composer': {
      return <ComposerView key={route.draftId} draftId={route.draftId} />;
    }
    default: {
      return unreachable(route);
    }
  }
}

export function App({ backend }: { backend: Backend }): React.JSX.Element {
  const store = useMemo(() => createAppStore(), []);
  return (
    <BackendProvider backend={backend}>
      <StoreContext value={store}>
        <LiveLists />
        <div className="flex h-full flex-col">
          <TitleBar />
          <main className="min-h-0 flex-1">
            <ErrorBoundary FallbackComponent={ViewError}>
              <CurrentView />
            </ErrorBoundary>
          </main>
          <QueuePanel />
        </div>
        <SettingsDialog />
        <ShortcutSheet />
        <Guide />
        <GlobalShortcuts />
        <DevDataToggle />
        <Toaster
          theme="dark"
          position="top-right"
          offset={{ top: 52, right: 16 }}
          toastOptions={{
            className: '!bg-raised !border-line-strong !text-ink !text-[12.5px] !font-sans',
          }}
        />
      </StoreContext>
    </BackendProvider>
  );
}
