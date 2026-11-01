import type { AppEvent } from '../../bindings/AppEvent';
import type { EditRecipe } from '../../bindings/EditRecipe';
import type { ErrorKind } from '../../bindings/ErrorKind';
import type { GroupId } from '../../bindings/GroupId';
import type { LibraryRoot } from '../../bindings/LibraryRoot';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PickStatus } from '../../bindings/PickStatus';
import type { RootId } from '../../bindings/RootId';
import { groupId } from '../../lib/ids';
import { BackendError } from '../backend-error';
import type { FakePhoto } from './fake-library';

export interface PhotoRecord extends FakePhoto {
  imported: boolean;
  status: PickStatus;
  rating: number;
  groupId: GroupId | null;
  recipe: EditRecipe | null;
  /** Hidden from the unhandled list with its group. */
  hidden: boolean;
}

export interface GroupRecord {
  id: GroupId;
  name: string;
  kind: 'auto' | 'manual';
  photoIds: PhotoId[];
}

export interface RootRecord extends LibraryRoot {
  importing: boolean;
}

export function fail(kind: ErrorKind, message: string): never {
  throw new BackendError(kind, message);
}

export function now(): string {
  return new Date().toISOString();
}

export function dayOf(shotAt: string): string {
  return shotAt.slice(0, 10);
}

export function byShotTime(left: PhotoRecord, right: PhotoRecord): number {
  return left.shotAt.localeCompare(right.shotAt) || left.id - right.id;
}

/** Library tables shared by the fake's command modules, plus the event channel. */
export class FakeStore {
  readonly roots = new Map<RootId, RootRecord>();
  readonly photos = new Map<PhotoId, PhotoRecord>();
  readonly groups = new Map<GroupId, GroupRecord>();
  readonly #listeners = new Set<(event: AppEvent) => void>();
  #nextGroup = 1;
  /** Photos in a job that was not cancelled; the publishing module supplies it. */
  postedPhotoIds: () => ReadonlySet<PhotoId> = () => new Set();

  subscribe(handler: (event: AppEvent) => void): () => void {
    this.#listeners.add(handler);
    return () => {
      this.#listeners.delete(handler);
    };
  }

  /** Delivers asynchronously, like a Tauri event arriving after the command returns. */
  emit(event: AppEvent): void {
    const snapshot = structuredClone(event);
    queueMicrotask(() => {
      for (const listener of this.#listeners) {
        listener(snapshot);
      }
    });
  }

  reserveGroupIds(count: number): number {
    const first = this.#nextGroup;
    this.#nextGroup += count;
    return first;
  }

  newGroup(name: string): GroupRecord {
    const group: GroupRecord = {
      id: groupId(this.reserveGroupIds(1)),
      name,
      kind: 'manual',
      photoIds: [],
    };
    this.groups.set(group.id, group);
    return group;
  }

  /** An imported photo, or a notFound error. */
  photo(id: PhotoId): PhotoRecord {
    const photo = this.photos.get(id);
    if (photo?.imported !== true) {
      return fail('notFound', `写真 ${id} はありません`);
    }
    return photo;
  }

  isAvailable(id: PhotoId): boolean {
    return this.photos.get(id)?.imported === true;
  }

  group(id: GroupId): GroupRecord {
    return this.groups.get(id) ?? fail('notFound', `グループ ${id} はありません`);
  }

  /** Whether a group went into a job that was not cancelled. */
  posted(group: GroupRecord): boolean {
    const posted = this.postedPhotoIds();
    return group.photoIds.some((id) => posted.has(id));
  }

  /** Still to deal with: not hidden, and neither it nor its group went into a live job. */
  unhandled(photo: PhotoRecord): boolean {
    if (photo.hidden || this.postedPhotoIds().has(photo.id)) {
      return false;
    }
    const group = photo.groupId === null ? undefined : this.groups.get(photo.groupId);
    return group === undefined || !this.posted(group);
  }

  /** Imported photos of a group in shooting order. */
  visible(group: GroupRecord): PhotoRecord[] {
    return group.photoIds
      .map((id) => this.photos.get(id))
      .filter((photo): photo is PhotoRecord => photo?.imported === true)
      .toSorted(byShotTime);
  }
}
