import { createContext, use } from 'react';
import { createStore, useStore } from 'zustand';
import type { StoreApi } from 'zustand';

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
  | { kind: 'editor'; photoId: PhotoId; back: ReturnRoute }
  | { kind: 'composer'; draftId: DraftId };

export type ReturnRoute = Exclude<Route, { kind: 'editor' }>;

/** What the library grid shows. */
export type Scope =
  | { kind: 'all' }
  | { kind: 'picked' }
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

export interface AppState extends Lists {
  route: Route;
  scope: Scope;
  selection: Selection;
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
      set({ scope, selection: EMPTY_SELECTION, route: { kind: 'library' } });
    },
    setSelection: (selection) => {
      set({ selection });
    },
    setLists: (lists) => {
      set(lists);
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
