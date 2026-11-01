import type { DraftId } from '../../bindings/DraftId';
import type { JobSummary } from '../../bindings/JobSummary';
import type { Settings } from '../../bindings/Settings';
import type { Backend, CommandArgs, CommandName, CommandResult } from '../backend';
import { toBackendError } from '../backend-error';
import { FakeGroups } from './fake-groups';
import { FakeInstagram } from './fake-instagram';
import { PICKED_ROOT_PATH, SEED_ROOT_PATH } from './fake-library';
import { FakePhotos } from './fake-photos';
import { FakePublishing } from './fake-publishing';
import { FakeStore, fail } from './fake-store';
import { WORST_CAPTION, WORST_ERROR, WORST_ROOT_PATH } from './fake-worst';

export interface FakeBackendOptions {
  /** Delay between import batches. */
  importBatchMs?: number;
  /** Photos made visible per import batch. */
  importBatchSize?: number;
  /** Delay between publish job steps. */
  jobStepMs?: number;
  /** How long an image analysis such as `suggest_straighten` takes. */
  analysisMs?: number;
  /** How long `list_photos` takes; 0 resolves on the next tick like other commands. */
  listPhotosMs?: number;
  /**
   * `demo` seeds a trip library; `worst` the worst realistic data (long names, missing EXIF,
   * over-limit drafts, jobs in every state, 1,300+ photos); `empty` is a first launch.
   */
  scenario?: FakeScenario;
  /** Start as if the first-launch guide had already been seen. */
  onboarded?: boolean;
}

export type FakeScenario = 'demo' | 'worst' | 'empty';

/** Drafts and jobs that put every queue state and every draft issue on screen at once. */
function seedWorstCase(store: FakeStore, publishing: FakePublishing): void {
  const ids = [...store.photos.keys()];
  for (const [index, id] of ids.entries()) {
    const photo = store.photos.get(id);
    if (photo !== undefined && index % 4 === 0) {
      photo.status = 'picked';
    } else if (photo !== undefined && index % 9 === 0) {
      photo.status = 'rejected';
    }
    if (photo !== undefined && index % 6 === 0) {
      photo.rating = 5;
    }
  }
  const draft = (title: string, count: number, caption = ''): DraftId => {
    const created = publishing.createDraft(title, 'portrait', ids.slice(0, count));
    publishing.updateDraft(created.id, { caption });
    return created.id;
  };
  draft(`${'ヘルシンキ大聖堂と元老院広場、'.repeat(3)}朝の港`, 12, WORST_CAPTION);
  draft('朝', 1);
  draft('', 0);
  const states: [string, Partial<JobSummary>][] = [
    [
      'サーリセルカの森（家族写真を含む、公開前に確認が必要なもの）',
      { state: 'failed', lastError: WORST_ERROR, attemptCount: 3 },
    ],
    [
      '🌌 オーロラ 🦌',
      {
        state: 'needsReview',
        lastError: 'media_publish がタイムアウトしました。公開されたか不明です。',
      },
    ],
    ['カウニスパー', { state: 'awaitingApproval', stepsDone: 31, stepsTotal: 32 }],
    ['ロヴァニエミ駅', { state: 'staging', stepsDone: 13, stepsTotal: 32 }],
    [
      'Ounasjoki',
      {
        state: 'published',
        stepsDone: 32,
        stepsTotal: 32,
        mediaId: '17895695668004550',
        permalink: 'https://www.instagram.com/p/DAbCdEfGhIj/',
      },
    ],
    ['ログキャビン', { state: 'cancelled' }],
  ];
  for (const [title, patch] of states) {
    publishing.seedJob(draft(title, 10, '#finland'), patch);
  }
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
  instagram: { appId: '', configId: '', redirectUri: '' },
  onboardingCompleted: false,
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
  let settings: Settings = {
    ...DEFAULT_SETTINGS,
    onboardingCompleted: options.onboarded ?? false,
  };
  const instagram = new FakeInstagram();
  const publishing = new FakePublishing(store, {
    stepMs: options.jobStepMs ?? 550,
    publisher: () => settings.publisher,
    render: (photoId, aspect) => photos.renderPreview(photoId, aspect),
  });
  const scenario = options.scenario ?? 'demo';
  if (scenario === 'demo') {
    photos.addRoot(SEED_ROOT_PATH);
  }
  if (scenario === 'worst') {
    photos.addRoot(WORST_ROOT_PATH);
    seedWorstCase(store, publishing);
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
    set_group_hidden: ({ groupId, hidden }) => groups.setHidden(groupId, hidden),
    get_recipe: ({ photoId }) => photos.getRecipe(photoId),
    save_recipe: ({ photoId, recipe }) => photos.saveRecipe(photoId, recipe),
    export_photo: ({ photoId }) => {
      store.photo(photoId);
      return `/Users/demo/Library/Caches/pictax/exports/${photoId}.jpg`;
    },
    get_render_preview: ({ photoId, aspect }) => photos.renderPreview(photoId, aspect),
    suggest_straighten: ({ photoId }) => photos.suggestStraighten(photoId),
    list_drafts: () => publishing.listDrafts(),
    create_draft: ({ title, aspect, photoIds }) => publishing.createDraft(title, aspect, photoIds),
    update_draft: ({ draftId, patch }) => publishing.updateDraft(draftId, patch),
    set_draft_items: ({ draftId, photoIds }) => publishing.setDraftItems(draftId, photoIds),
    delete_draft: ({ draftId }) => publishing.deleteDraft(draftId),
    set_draft_location: ({ draftId, locationId }) =>
      publishing.setDraftLocation(draftId, locationId),
    list_locations: () => publishing.locations.list(),
    add_location: ({ link, name }) => publishing.locations.add(link, name),
    delete_location: ({ locationId }) => {
      publishing.locations.delete(locationId);
      return null;
    },
    enqueue_draft: ({ draftId }) => publishing.enqueue(draftId),
    list_jobs: () => publishing.listJobs(),
    approve_publish: ({ jobId }) => publishing.approve(jobId),
    cancel_job: ({ jobId }) => publishing.cancel(jobId),
    retry_job: ({ jobId }) => publishing.retry(jobId),
    resolve_review: ({ jobId, resolution }) => publishing.resolveReview(jobId, resolution),
    instagram_auth_url: () => instagram.authUrl(settings.instagram),
    instagram_complete_auth: ({ redirectedUrl }) => instagram.completeAuth(redirectedUrl),
    instagram_status: () => instagram.status(),
    instagram_logout: () => instagram.logout(),
    set_secret: ({ kind, value }) => instagram.setSecret(kind, value),
    has_secret: ({ kind }) => instagram.hasSecret(kind),
    get_settings: () => settings,
    update_settings: ({ settings: next }) => {
      if (!validSettings(next)) {
        fail('invalid', '設定値が範囲外です');
      }
      settings = next;
      return settings;
    },
  };

  /** Commands that take real time in the app; everything else resolves on the next tick. */
  const delays: Partial<Record<CommandName, number>> = {
    suggest_straighten: options.analysisMs ?? 250,
    list_photos: options.listPhotosMs ?? 0,
  };

  return {
    invoke: async (command, ...args) => {
      // Commands resolve on a later tick, like IPC; an image analysis takes as long as a real one.
      const delay = delays[command] ?? 0;
      if (delay > 0) {
        const waited = Promise.withResolvers<null>();
        setTimeout(() => {
          waited.resolve(null);
        }, delay);
        await waited.promise;
      } else {
        await Promise.resolve();
      }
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
    openExternal: async (url) => {
      await Promise.resolve();
      globalThis.open(url, '_blank', 'noopener,noreferrer');
    },
  };
}
