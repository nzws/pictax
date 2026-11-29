import { use, useEffect } from 'react';

import { useAppEvents, useBackend } from './backend-context';
import { StoreContext } from './store';
import type { Lists } from './store';
import { useBackendQuery } from './use-backend-query';

/** Keeps the app-wide lists in the store in sync with the backend's change events. */
export function LiveLists(): null {
  const backend = useBackend();
  const store = use(StoreContext);
  const roots = useBackendQuery('roots', () => backend.invoke('list_library_roots'), [
    'importProgress',
  ]);
  const days = useBackendQuery('days', () => backend.invoke('list_days'), ['photosChanged']);
  // A group counts as posted while a live job holds its photos, so job changes move it too.
  const groups = useBackendQuery('groups', () => backend.invoke('list_groups'), [
    'groupsChanged',
    'jobChanged',
  ]);
  // A draft's `activeJobId` derives from its jobs, so a job change can change the draft.
  const drafts = useBackendQuery('drafts', () => backend.invoke('list_drafts'), [
    'draftsChanged',
    'photosChanged',
    'jobChanged',
  ]);
  const jobs = useBackendQuery('jobs', () => backend.invoke('list_jobs'), ['jobChanged']);

  useAppEvents(['importProgress'], (event) => {
    if (event.type === 'importProgress') {
      store?.getState().recordImport(event.progress);
    }
  });

  useEffect(() => {
    const lists: Partial<Lists> = {};
    if (roots.data !== undefined) {
      lists.roots = roots.data;
    }
    if (days.data !== undefined) {
      lists.days = days.data;
    }
    if (groups.data !== undefined) {
      lists.groups = groups.data;
    }
    if (drafts.data !== undefined) {
      lists.drafts = drafts.data;
    }
    if (jobs.data !== undefined) {
      lists.jobs = jobs.data;
    }
    store?.getState().setLists(lists);
  }, [store, roots.data, days.data, groups.data, drafts.data, jobs.data]);

  return null;
}
