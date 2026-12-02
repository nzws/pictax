import type { LocationId } from '../../bindings/LocationId';
import type { PostLocation } from '../../bindings/PostLocation';
import { locationLinkError, locationNameError, parseLocationLink } from '../../lib/location';
import { fail } from './fake-store';
import type { FakeStore } from './fake-store';

/** The location history, as the `location` table keeps it. */
export class FakeLocations {
  readonly #store: FakeStore;
  /** Insertion order is use order, newest last. */
  readonly #names = new Map<LocationId, string>();

  constructor(store: FakeStore) {
    this.#store = store;
  }

  get(id: LocationId | null): PostLocation | null {
    const name = id === null ? undefined : this.#names.get(id);
    return id === null || name === undefined ? null : { id, name };
  }

  #use(id: LocationId, name: string): void {
    this.#names.delete(id);
    this.#names.set(id, name);
    this.#store.emit({ type: 'locationsChanged' });
  }

  /** Moves a known location to the top, as choosing it for a draft does. */
  touch(id: LocationId): void {
    this.#use(id, this.#names.get(id) ?? fail('notFound', `場所 ${id} はありません`));
  }

  list(): PostLocation[] {
    return [...this.#names].map(([id, name]) => ({ id, name })).toReversed();
  }

  add(link: string, typedName: string): PostLocation {
    const parsed =
      parseLocationLink(link) ??
      fail('invalid', locationLinkError(link) ?? 'リンクを入力してください');
    const issue = locationNameError(typedName, parsed);
    if (issue !== null) {
      fail('invalid', issue);
    }
    const typed = typedName.trim();
    const location = { id: parsed.id, name: typed === '' ? (parsed.slugName ?? '') : typed };
    this.#use(location.id, location.name);
    this.#store.emit({ type: 'draftsChanged' });
    return location;
  }

  /** Drafts still hold the id; `get` reads it as no location from now on. */
  delete(id: LocationId): void {
    if (!this.#names.delete(id)) {
      fail('notFound', `場所 ${id} はありません`);
    }
    this.#store.emit({ type: 'locationsChanged' });
    this.#store.emit({ type: 'draftsChanged' });
  }
}
