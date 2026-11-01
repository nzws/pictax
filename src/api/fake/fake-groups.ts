import type { GroupId } from '../../bindings/GroupId';
import type { GroupSummary } from '../../bindings/GroupSummary';
import type { PhotoId } from '../../bindings/PhotoId';
import { dayOf, fail } from './fake-store';
import type { FakeStore, GroupRecord } from './fake-store';

/** Automatic groups plus the manual merge / split / move / rename corrections. */
export class FakeGroups {
  readonly #store: FakeStore;

  constructor(store: FakeStore) {
    this.#store = store;
  }

  #summary(group: GroupRecord): GroupSummary | null {
    const photos = this.#store.visible(group);
    const [first] = photos;
    if (first === undefined) {
      return null;
    }
    const recommended = photos.reduce((best, photo) => (photo.score > best.score ? photo : best));
    return {
      id: group.id,
      name: group.name,
      kind: group.kind,
      day: dayOf(first.shotAt),
      photoCount: photos.length,
      pickedCount: photos.filter((photo) => photo.status === 'picked').length,
      coverPhotoId: first.id,
      recommendedPhotoId: recommended.id,
      hidden: photos.every((photo) => photo.hidden),
      posted: this.#store.posted(group),
    };
  }

  list(): GroupSummary[] {
    const firstShot = (group: GroupRecord): string => this.#store.visible(group)[0]?.shotAt ?? '';
    return [...this.#store.groups.values()]
      .toSorted((left, right) => firstShot(left).localeCompare(firstShot(right)))
      .map((group) => this.#summary(group))
      .filter((group): group is GroupSummary => group !== null);
  }

  #changed(photoIds: PhotoId[]): void {
    for (const group of this.#store.groups.values()) {
      if (group.photoIds.length === 0) {
        this.#store.groups.delete(group.id);
      }
    }
    this.#store.emit({ type: 'groupsChanged' });
    this.#store.emit({ type: 'photosChanged', photoIds });
  }

  merge(ids: GroupId[]): GroupId {
    const [target, ...rest] = ids.map((id) => this.#store.group(id));
    if (target === undefined || rest.length === 0) {
      return fail('invalid', '統合するには2つ以上のグループを選んでください');
    }
    const moved = rest.flatMap((group) => group.photoIds);
    for (const id of moved) {
      const photo = this.#store.photos.get(id);
      if (photo !== undefined) {
        photo.groupId = target.id;
      }
    }
    target.photoIds.push(...moved);
    target.kind = 'manual';
    for (const group of rest) {
      group.photoIds = [];
    }
    this.#changed(moved);
    return target.id;
  }

  split(id: GroupId, at: PhotoId): GroupId {
    const group = this.#store.group(id);
    const ordered = this.#store.visible(group);
    const index = ordered.findIndex((photo) => photo.id === at);
    if (index <= 0) {
      fail('invalid', '分割位置はグループの2枚目以降を選んでください');
    }
    const tail = ordered.slice(index);
    const created = this.#store.newGroup(`${group.name}（後半）`);
    created.photoIds = tail.map((photo) => photo.id);
    const tailIds = new Set(created.photoIds);
    group.photoIds = group.photoIds.filter((photoId) => !tailIds.has(photoId));
    group.kind = 'manual';
    for (const photo of tail) {
      photo.groupId = created.id;
    }
    this.#changed(created.photoIds);
    return created.id;
  }

  move(ids: PhotoId[], target: GroupId | null): GroupId {
    for (const id of ids) {
      this.#store.photo(id);
    }
    const destination =
      target === null ? this.#store.newGroup('新しいグループ') : this.#store.group(target);
    const moving = new Set(ids);
    for (const group of this.#store.groups.values()) {
      group.photoIds = group.photoIds.filter((photoId) => !moving.has(photoId));
    }
    destination.photoIds.push(...ids);
    destination.kind = 'manual';
    for (const id of ids) {
      this.#store.photo(id).groupId = destination.id;
    }
    this.#changed(ids);
    return destination.id;
  }

  setHidden(id: GroupId, hidden: boolean): null {
    for (const photoId of this.#store.group(id).photoIds) {
      const photo = this.#store.photos.get(photoId);
      if (photo !== undefined) {
        photo.hidden = hidden;
      }
    }
    this.#store.emit({ type: 'groupsChanged' });
    return null;
  }

  rename(id: GroupId, name: string): null {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      fail('invalid', 'グループ名を入力してください');
    }
    this.#store.group(id).name = trimmed;
    this.#store.emit({ type: 'groupsChanged' });
    return null;
  }
}
