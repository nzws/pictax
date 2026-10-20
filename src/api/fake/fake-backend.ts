import type { Settings } from '../../bindings/Settings';
import type { Backend, CommandArgs, CommandName, CommandResult } from '../backend';
import { toBackendError } from '../backend-error';
import { FakeGroups } from './fake-groups';
import { PICKED_ROOT_PATH, SEED_ROOT_PATH } from './fake-library';
import { FakePhotos } from './fake-photos';
import { FakePublishing } from './fake-publishing';
import { FakeStore, fail } from './fake-store';

export interface FakeBackendOptions {
  /** Delay between import batches. */
  importBatchMs?: number;
  /** Photos made visible per import batch. */
  importBatchSize?: number;
  /** Delay between publish job steps. */
  jobStepMs?: number;
  /** Start with no library roots, as on first launch. */
  empty?: boolean;
}

type Handlers = {
  [K in CommandName]: (
    ...args: CommandArgs<K> extends undefined ? [] : [CommandArgs<K>]
  ) => CommandResult<K>;
};

export const DEFAULT_SETTINGS: Settings = {
  publisher: 'mock',
  renderConcurrency: 2,
  jpegQuality: 90,
  exportWidth: 1080,
  stripExif: true,
  groupTimeGapSecs: 90,
  groupDistanceM: 150,
  groupHashDistance: 12,
  staging: { endpoint: '', bucket: '', region: 'auto', accessKeyId: '', publicBaseUrl: '' },
  instagram: { appId: '', redirectUri: '' },
};

function validSettings(settings: Settings): boolean {
  return (
    Number.isInteger(settings.renderConcurrency) &&
    settings.renderConcurrency >= 1 &&
    settings.renderConcurrency <= 8 &&
    settings.jpegQuality >= 1 &&
    settings.jpegQuality <= 100 &&
    settings.exportWidth >= 320 &&
    settings.exportWidth <= 1440 &&
    settings.groupTimeGapSecs > 0 &&
    settings.groupDistanceM > 0 &&
    settings.groupHashDistance >= 0
  );
}

/** In-memory backend with the real command surface, used when not running inside Tauri. */
export function createFakeBackend(options: FakeBackendOptions = {}): Backend {
  const store = new FakeStore();
  const photos = new FakePhotos(store, {
    batchMs: options.importBatchMs ?? 90,
    batchSize: options.importBatchSize ?? 6,
  });
  const groups = new FakeGroups(store);
  let settings = DEFAULT_SETTINGS;
  const publishing = new FakePublishing(store, options.jobStepMs ?? 550, () => settings.publisher);
  if (options.empty !== true) {
    photos.addRoot(SEED_ROOT_PATH);
  }
  let picks = 0;

  const handlers: Handlers = {
    add_library_root: ({ path }) => photos.addRoot(path),
    list_library_roots: () => photos.listRoots(),
    remove_library_root: ({ rootId }) => photos.removeRoot(rootId),
    rescan_library_root: ({ rootId }) => photos.rescanRoot(rootId),
    list_photos: ({ filter }) => photos.listPhotos(filter),
    list_days: () => photos.listDays(),
    get_photo: ({ photoId }) => photos.getPhoto(photoId),
    set_photo_status: ({ photoIds, status }) => photos.setStatus(photoIds, status),
    set_photo_rating: ({ photoId, rating }) => photos.setRating(photoId, rating),
    get_preview_path: ({ photoId }) => photos.previewPath(photoId),
    list_groups: () => groups.list(),
    regroup: () => {
      store.emit({ type: 'groupsChanged' });
      return null;
    },
    merge_groups: ({ groupIds }) => groups.merge(groupIds),
    split_group: ({ groupId, atPhotoId }) => groups.split(groupId, atPhotoId),
    move_photos: ({ photoIds, target }) => groups.move(photoIds, target),
    rename_group: ({ groupId, name }) => groups.rename(groupId, name),
    get_recipe: ({ photoId }) => photos.getRecipe(photoId),
    save_recipe: ({ photoId, recipe }) => photos.saveRecipe(photoId, recipe),
    export_photo: ({ photoId }) => {
      store.photo(photoId);
      return `/Users/demo/Library/Caches/pictax/exports/${photoId}.jpg`;
    },
    list_drafts: () => publishing.listDrafts(),
    create_draft: ({ title, aspect, photoIds }) => publishing.createDraft(title, aspect, photoIds),
    update_draft: ({ draftId, patch }) => publishing.updateDraft(draftId, patch),
    set_draft_items: ({ draftId, photoIds }) => publishing.setDraftItems(draftId, photoIds),
    delete_draft: ({ draftId }) => publishing.deleteDraft(draftId),
    enqueue_draft: ({ draftId }) => publishing.enqueue(draftId),
    list_jobs: () => publishing.listJobs(),
    approve_publish: ({ jobId }) => publishing.approve(jobId),
    cancel_job: ({ jobId }) => publishing.cancel(jobId),
    retry_job: ({ jobId }) => publishing.retry(jobId),
    resolve_review: ({ jobId, resolution }) => publishing.resolveReview(jobId, resolution),
    get_settings: () => settings,
    update_settings: ({ settings: next }) => {
      if (!validSettings(next)) {
        fail('invalid', '設定値が範囲外です');
      }
      settings = next;
      return settings;
    },
  };

  return {
    invoke: async (command, ...args) => {
      // Commands resolve on a later tick, like IPC.
      await Promise.resolve();
      try {
        const handler = handlers[command];
        return structuredClone(handler(...args));
      } catch (error) {
        throw toBackendError(error);
      }
    },
    listen: async (handler) => {
      await Promise.resolve();
      return store.subscribe(handler);
    },
    fileUrl: (path) => photos.fileUrl(path),
    pickFolder: async () => {
      await Promise.resolve();
      picks += 1;
      return picks === 1 ? PICKED_ROOT_PATH : `${PICKED_ROOT_PATH} ${picks}`;
    },
  };
}
