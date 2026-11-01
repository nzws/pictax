import { createContext, use } from 'react';
import { createStore, useStore } from 'zustand';
import type { StoreApi } from 'zustand';

import type { Aspect } from '../bindings/Aspect';
import type { DaySummary } from '../bindings/DaySummary';
import type { Draft } from '../bindings/Draft';
import type { DraftId } from '../bindings/DraftId';
import type { GroupId } from '../bindings/GroupId';
import type { GroupSummary } from '../bindings/GroupSummary';
import type { ImportProgress } from '../bindings/ImportProgress';
import type { JobSummary } from '../bindings/JobSummary';
import type { LibraryRoot } from '../bindings/LibraryRoot';
import type { PhotoFilter } from '../bindings/PhotoFilter';
import type { PhotoId } from '../bindings/PhotoId';
import type { RootId } from '../bindings/RootId';
import { EMPTY_SELECTION } from '../lib/selection';
import type { Selection } from '../lib/selection';
import { unreachable } from '../lib/unreachable';

/** Screens. The editor remembers where it was opened from so Escape returns there. */
export type Route =
  | { kind: 'library' }
  | { kind: 'compare'; groupId: GroupId; photoId: PhotoId | null }
  | {
      kind: 'editor';
      photoId: PhotoId;
      back: ReturnRoute;
      /** Opened for a post: an uncropped photo starts cropped to the post's aspect. */
      postAspect?: Aspect;
    }
  | { kind: 'composer'; draftId: DraftId };

export type ReturnRoute = Exclude<Route, { kind: 'editor' }>;

/** What the library grid shows. */
export type Scope =
  | { kind: 'all' }
  | { kind: 'picked' }
  | { kind: 'unhandled' }
  | { kind: 'root'; rootId: RootId }
  | { kind: 'day'; day: string }
  | { kind: 'group'; groupId: GroupId };

export function scopeFilter(scope: Scope): PhotoFilter {
  switch (scope.kind) {
    case 'all': {
      return {};
    }
    case 'picked': {
      return { status: 'picked' };
    }
    case 'unhandled': {
      return { unhandled: true };
    }
    case 'root': {
      return { rootId: scope.rootId };
    }
    case 'day': {
      return { day: scope.day };
    }
    case 'group': {
      return { groupId: scope.groupId };
    }
    default: {
      return unreachable(scope);
    }
  }
}

export function sameScope(left: Scope, right: Scope): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Which help surface is open: the step-by-step guide, the shortcut list, or neither. */
export type Help = 'closed' | 'guide' | 'shortcuts';

export interface Lists {
  roots: LibraryRoot[];
  days: DaySummary[];
  groups: GroupSummary[];
  drafts: Draft[];
  jobs: JobSummary[];
}

/** Key of a library list in `listMemory`. */
export function scopeKey(scope: Scope): string {
  return JSON.stringify(scope);
}

/**
 * The first photo of the topmost mostly-visible row, and how far past that row's top the list
 * was scrolled as a fraction of the row's height, so the position survives a size change.
 */
export interface ScrollAnchor {
  photoId: PhotoId;
  rowFraction: number;
}

/**
 * What each library list looked like when the user left it, so coming back restores it. Scroll
 * anchors change on every scroll frame and only the grid reads them, so they live in a mutable
 * map that does not notify subscribers; selections go through `set` like any state.
 */
export interface ListMemory {
  readonly anchors: Map<string, ScrollAnchor>;
  selections: Readonly<Record<string, Selection>>;
}

export type ThumbnailSize = 's' | 'm' | 'l';

/** Keys of the lists that still exist, so memories of deleted groups or folders are dropped. */
function liveScopeKeys(lists: Lists): Set<string> {
  return new Set([
    scopeKey({ kind: 'all' }),
    scopeKey({ kind: 'picked' }),
    scopeKey({ kind: 'unhandled' }),
    ...lists.roots.map((root) => scopeKey({ kind: 'root', rootId: root.id })),
    ...lists.days.map((day) => scopeKey({ kind: 'day', day: day.day })),
    ...lists.groups.map((group) => scopeKey({ kind: 'group', groupId: group.id })),
  ]);
}

function forgetDeletedLists(memory: ListMemory, live: ReadonlySet<string>): ListMemory {
  for (const key of memory.anchors.keys()) {
    if (!live.has(key)) {
      memory.anchors.delete(key);
    }
  }
  const selections = Object.fromEntries(
    Object.entries(memory.selections).filter(([key]) => live.has(key)),
  );
  return { anchors: memory.anchors, selections };
}

export interface AppState extends Lists {
  route: Route;
  scope: Scope;
  selection: Selection;
  listMemory: ListMemory;
  thumbnailSize: ThumbnailSize;
  setThumbnailSize: (size: ThumbnailSize) => void;
  imports: Readonly<Record<number, ImportProgress>>;
  settingsOpen: boolean;
  queueOpen: boolean;
  help: Help;
  navigate: (route: Route) => void;
  setScope: (scope: Scope) => void;
  setSelection: (selection: Selection) => void;
  setLists: (lists: Partial<Lists>) => void;
  recordImport: (progress: ImportProgress) => void;
  setSettingsOpen: (open: boolean) => void;
  setQueueOpen: (open: boolean) => void;
  setHelp: (help: Help) => void;
}

export type AppStore = StoreApi<AppState>;

export function createAppStore(): AppStore {
  return createStore<AppState>()((set) => ({
    route: { kind: 'library' },
    scope: { kind: 'all' },
    selection: EMPTY_SELECTION,
    listMemory: { anchors: new Map(), selections: {} },
    thumbnailSize: 'm',
    setThumbnailSize: (thumbnailSize) => {
      set({ thumbnailSize });
    },
    imports: {},
    settingsOpen: false,
    queueOpen: false,
    help: 'closed',
    roots: [],
    days: [],
    groups: [],
    drafts: [],
    jobs: [],
    navigate: (route) => {
      set({ route });
    },
    setScope: (scope) => {
      set((state) => {
        const selections = {
          ...state.listMemory.selections,
          [scopeKey(state.scope)]: state.selection,
        };
        return {
          scope,
          selection: selections[scopeKey(scope)] ?? EMPTY_SELECTION,
          route: { kind: 'library' },
          listMemory: { anchors: state.listMemory.anchors, selections },
        };
      });
    },
    setSelection: (selection) => {
      set({ selection });
    },
    setLists: (lists) => {
      set((state) => {
        const next = { ...state, ...lists };
        return {
          ...lists,
          listMemory: forgetDeletedLists(state.listMemory, liveScopeKeys(next)),
        };
      });
    },
    recordImport: (progress) => {
      set((state) => ({ imports: { ...state.imports, [progress.rootId]: progress } }));
    },
    setSettingsOpen: (settingsOpen) => {
      set({ settingsOpen });
    },
    setQueueOpen: (queueOpen) => {
      set({ queueOpen });
    },
    setHelp: (help) => {
      set({ help });
    },
  }));
}

export const StoreContext = createContext<AppStore | null>(null);

export function useApp<T>(selector: (state: AppState) => T): T {
  const store = use(StoreContext);
  if (store === null) {
    throw new Error('StoreContext is missing');
  }
  return useStore(store, selector);
}
