import type { DraftId } from '../bindings/DraftId';
import type { GroupId } from '../bindings/GroupId';
import type { JobId } from '../bindings/JobId';
import type { LocationId } from '../bindings/LocationId';
import type { PhotoId } from '../bindings/PhotoId';
import type { RootId } from '../bindings/RootId';

// IDs are minted by the backend. These guards brand a raw integer where the frontend
// itself is the source of truth (the in-browser fake backend and tests).

function isId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function brand<T extends number>(guard: (value: number) => value is T, value: number): T {
  if (!guard(value)) {
    throw new RangeError(`not a valid id: ${value}`);
  }
  return value;
}

const isPhotoId = (value: number): value is PhotoId => isId(value);
const isGroupId = (value: number): value is GroupId => isId(value);
const isRootId = (value: number): value is RootId => isId(value);
const isDraftId = (value: number): value is DraftId => isId(value);
const isJobId = (value: number): value is JobId => isId(value);

export const photoId = (value: number): PhotoId => brand(isPhotoId, value);
export const groupId = (value: number): GroupId => brand(isGroupId, value);
export const rootId = (value: number): RootId => brand(isRootId, value);
export const draftId = (value: number): DraftId => brand(isDraftId, value);
export const jobId = (value: number): JobId => brand(isJobId, value);

const isLocationId = (value: string): value is LocationId => /^\d{1,30}$/u.test(value);

export function locationId(value: string): LocationId {
  if (!isLocationId(value)) {
    throw new RangeError(`not a valid location id: ${value}`);
  }
  return value;
}
