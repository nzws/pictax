import type { Aspect } from '../../bindings/Aspect';
import type { DaySummary } from '../../bindings/DaySummary';
import type { EditRecipe } from '../../bindings/EditRecipe';
import type { GroupId } from '../../bindings/GroupId';
import type { LibraryRoot } from '../../bindings/LibraryRoot';
import type { PhotoDetail } from '../../bindings/PhotoDetail';
import type { PhotoFilter } from '../../bindings/PhotoFilter';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import type { PickStatus } from '../../bindings/PickStatus';
import type { RootId } from '../../bindings/RootId';
import { ASPECT_RATIO } from '../../lib/geometry';
import { rootId } from '../../lib/ids';
import { DEFAULT_RECIPE, isValidRecipe, sameRecipe } from '../../lib/recipe';
import { renderedSvg, shotSvg, svgDataUrl } from './fake-images';
import { SEED_ROOT_PATH, generateLibrary } from './fake-library';
import type { GeneratedLibrary } from './fake-library';
import { byShotTime, dayOf, fail, now } from './fake-store';
import type { FakeStore, PhotoRecord, RootRecord } from './fake-store';
import { WORST_ROOT_PATH, WORST_SCALE, worstLibrary } from './fake-worst';

const THUMB_EDGE = 480;
const PREVIEW_EDGE = 1600;
const RENDER_PREVIEW_WIDTH = 540;
const FAKE_PATH = /^fake:\/\/(?<size>thumb|preview)\/(?<id>\d+)$/u;

export interface ImportPacing {
  batchMs: number;
  batchSize: number;
}

function summary(photo: PhotoRecord): PhotoSummary {
  return {
    id: photo.id,
    rootId: photo.rootId,
    fileName: photo.fileName,
    format: photo.fileName.endsWith('.HEIC') ? 'heic' : 'jpeg',
    importState: 'ready',
    shotAt: photo.shotAt,
    width: photo.shot.width,
    height: photo.shot.height,
    hasGps: photo.detail.gpsLat !== null,
    status: photo.status,
    rating: photo.rating,
    groupId: photo.groupId,
    thumbPath: `fake://thumb/${photo.id}`,
    score: photo.score,
    edited: photo.recipe !== null && !sameRecipe(photo.recipe, DEFAULT_RECIPE),
  };
}

function matches(photo: PhotoRecord, filter: PhotoFilter): boolean {
  return (
    photo.imported &&
    (filter.rootId === undefined || photo.rootId === filter.rootId) &&
    (filter.groupId === undefined || photo.groupId === filter.groupId) &&
    (filter.day === undefined || dayOf(photo.shotAt) === filter.day) &&
    (filter.status === undefined || photo.status === filter.status)
  );
}

/** Library roots, photo rows, ratings and edit recipes. */
export class FakePhotos {
  readonly #store: FakeStore;
  readonly #pacing: ImportPacing;
  readonly #urls = new Map<string, string>();
  #nextRoot = 1;
  #nextPhoto = 1;

  constructor(store: FakeStore, pacing: ImportPacing) {
    this.#store = store;
    this.#pacing = pacing;
  }

  fileUrl(path: string): string {
    const cached = this.#urls.get(path);
    if (cached !== undefined) {
      return cached;
    }
    const match = FAKE_PATH.exec(path)?.groups;
    const photo = [...this.#store.photos.values()].find(
      (candidate) => String(candidate.id) === match?.['id'],
    );
    if (photo === undefined) {
      return path;
    }
    const edge = match?.['size'] === 'preview' ? PREVIEW_EDGE : THUMB_EDGE;
    const url = svgDataUrl(shotSvg(photo.shot, edge));
    this.#urls.set(path, url);
    return url;
  }

  addRoot(path: string): LibraryRoot {
    if ([...this.#store.roots.values()].some((root) => root.path === path)) {
      fail('conflict', `フォルダはすでに追加されています: ${path}`);
    }
    const id = rootId(this.#nextRoot);
    this.#nextRoot += 1;
    const worst = path === WORST_ROOT_PATH;
    const generated = generateLibrary({
      rootId: id,
      rootPath: path,
      firstPhotoId: this.#nextPhoto,
      firstGroupId: this.#store.reserveGroupIds(0),
      seed: 7 + id * 31,
      ...(path === SEED_ROOT_PATH || worst ? {} : { scenes: [4, 6, 9, 10] }),
      ...(worst ? { countScale: WORST_SCALE } : {}),
    });
    const library = worst ? worstLibrary(generated) : generated;
    this.#nextPhoto += library.photos.length;
    this.#store.reserveGroupIds(library.groups.length);
    for (const photo of library.photos) {
      this.#store.photos.set(photo.id, {
        ...photo,
        imported: false,
        status: 'unreviewed',
        rating: 0,
        groupId: null,
        recipe: null,
        hidden: false,
      });
    }
    for (const group of library.groups) {
      this.#store.groups.set(group.id, { ...group, photoIds: [...group.photoIds] });
    }
    const root: RootRecord = { id, path, addedAt: now(), photoCount: 0, importing: true };
    this.#store.roots.set(id, root);
    this.#runImport(root, library);
    return { id, path, addedAt: root.addedAt, photoCount: 0 };
  }

  /** Reveals photos in batches with progress events, like the indexer working through a folder. */
  #runImport(root: RootRecord, library: GeneratedLibrary): void {
    const pending = [...library.photos];
    const total = pending.length;
    const groupOf = new Map<PhotoId, GroupId>(
      library.groups.flatMap((group) => group.photoIds.map((id) => [id, group.id] as const)),
    );
    const step = (): void => {
      if (!this.#store.roots.has(root.id)) {
        return;
      }
      const batch = pending.splice(0, this.#pacing.batchSize);
      for (const photo of batch) {
        const record = this.#store.photos.get(photo.id);
        if (record !== undefined) {
          record.imported = true;
          record.groupId = groupOf.get(photo.id) ?? null;
        }
      }
      root.photoCount = total - pending.length;
      root.importing = pending.length > 0;
      const progress = {
        rootId: root.id,
        discovered: total,
        processed: root.photoCount,
        failed: 0,
        done: !root.importing,
        error: null,
      };
      this.#store.emit({ type: 'importProgress', progress });
      this.#store.emit({ type: 'photosChanged', photoIds: batch.map((photo) => photo.id) });
      this.#store.emit({ type: 'groupsChanged' });
      if (root.importing) {
        setTimeout(step, this.#pacing.batchMs);
      }
    };
    setTimeout(step, this.#pacing.batchMs);
  }

  listRoots(): LibraryRoot[] {
    return [...this.#store.roots.values()].map(({ id, path, addedAt, photoCount }) => ({
      id,
      path,
      addedAt,
      photoCount,
    }));
  }

  removeRoot(id: RootId): null {
    if (!this.#store.roots.delete(id)) {
      fail('notFound', `フォルダ ${id} はありません`);
    }
    const removed = [...this.#store.photos.values()].filter((photo) => photo.rootId === id);
    for (const photo of removed) {
      this.#store.photos.delete(photo.id);
    }
    for (const group of this.#store.groups.values()) {
      group.photoIds = group.photoIds.filter((photoId) => this.#store.photos.has(photoId));
      if (group.photoIds.length === 0) {
        this.#store.groups.delete(group.id);
      }
    }
    this.#store.emit({ type: 'photosChanged', photoIds: removed.map((photo) => photo.id) });
    this.#store.emit({ type: 'groupsChanged' });
    return null;
  }

  rescanRoot(id: RootId): null {
    const root = this.#store.roots.get(id) ?? fail('notFound', `フォルダ ${id} はありません`);
    const count = root.photoCount;
    this.#store.emit({
      type: 'importProgress',
      progress: {
        rootId: id,
        discovered: count,
        processed: count,
        failed: 0,
        done: true,
        error: null,
      },
    });
    return null;
  }

  listPhotos(filter: PhotoFilter): PhotoSummary[] {
    return [...this.#store.photos.values()]
      .filter((photo) => matches(photo, filter))
      .filter((photo) => filter.unhandled !== true || this.#store.unhandled(photo))
      .toSorted(byShotTime)
      .map((photo) => summary(photo));
  }

  listDays(): DaySummary[] {
    const counts = new Map<string, number>();
    for (const photo of this.#store.photos.values()) {
      if (photo.imported) {
        const day = dayOf(photo.shotAt);
        counts.set(day, (counts.get(day) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .toSorted(([left], [right]) => left.localeCompare(right))
      .map(([day, photoCount]) => ({ day, photoCount }));
  }

  getPhoto(id: PhotoId): PhotoDetail {
    const photo = this.#store.photo(id);
    return { summary: summary(photo), ...photo.detail };
  }

  setStatus(ids: PhotoId[], status: PickStatus): null {
    for (const id of ids) {
      this.#store.photo(id).status = status;
    }
    this.#store.emit({ type: 'photosChanged', photoIds: ids });
    this.#store.emit({ type: 'groupsChanged' });
    return null;
  }

  setRating(id: PhotoId, rating: number): null {
    if (!Number.isInteger(rating) || rating < 0 || rating > 5) {
      fail('invalid', `評価は0〜5です: ${rating}`);
    }
    this.#store.photo(id).rating = rating;
    this.#store.emit({ type: 'photosChanged', photoIds: [id] });
    return null;
  }

  previewPath(id: PhotoId): string {
    this.#store.photo(id);
    return `fake://preview/${id}`;
  }

  /** `get_render_preview`: a path per photo, aspect and recipe, like the Rust cache key. */
  renderPreview(id: PhotoId, aspect: Aspect | null): string {
    const photo = this.#store.photo(id);
    const recipe = photo.recipe ?? DEFAULT_RECIPE;
    const path = `fake://render/${id}/${aspect ?? 'original'}/${encodeURIComponent(JSON.stringify(recipe))}`;
    if (!this.#urls.has(path)) {
      const ratio = aspect === null ? photo.shot.width / photo.shot.height : ASPECT_RATIO[aspect];
      this.#urls.set(
        path,
        svgDataUrl(renderedSvg(photo.shot, recipe, { ratio, width: RENDER_PREVIEW_WIDTH })),
      );
    }
    return path;
  }

  /** `suggest_straighten`: every third photo has no line; the rest lean a fixed ±3° or less. */
  suggestStraighten(id: PhotoId): number | null {
    this.#store.photo(id);
    const tenths = ((id * 37) % 61) - 30;
    return id % 3 === 0 ? null : (tenths || 12) / 10;
  }

  getRecipe(id: PhotoId): EditRecipe {
    return this.#store.photo(id).recipe ?? DEFAULT_RECIPE;
  }

  saveRecipe(id: PhotoId, recipe: EditRecipe): null {
    if (!isValidRecipe(recipe)) {
      fail('invalid', `edit recipe out of range: ${JSON.stringify(recipe)}`);
    }
    this.#store.photo(id).recipe = recipe;
    this.#store.emit({ type: 'photosChanged', photoIds: [id] });
    return null;
  }
}
