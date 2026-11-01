import type { AppEvent } from '../bindings/AppEvent';
import type { Aspect } from '../bindings/Aspect';
import type { DaySummary } from '../bindings/DaySummary';
import type { Draft } from '../bindings/Draft';
import type { DraftId } from '../bindings/DraftId';
import type { DraftPatch } from '../bindings/DraftPatch';
import type { EditRecipe } from '../bindings/EditRecipe';
import type { GroupId } from '../bindings/GroupId';
import type { GroupSummary } from '../bindings/GroupSummary';
import type { InstagramStatus } from '../bindings/InstagramStatus';
import type { JobId } from '../bindings/JobId';
import type { JobSummary } from '../bindings/JobSummary';
import type { LibraryRoot } from '../bindings/LibraryRoot';
import type { LocationId } from '../bindings/LocationId';
import type { PhotoDetail } from '../bindings/PhotoDetail';
import type { PhotoFilter } from '../bindings/PhotoFilter';
import type { PhotoId } from '../bindings/PhotoId';
import type { PhotoSummary } from '../bindings/PhotoSummary';
import type { PickStatus } from '../bindings/PickStatus';
import type { PostLocation } from '../bindings/PostLocation';
import type { ReviewResolution } from '../bindings/ReviewResolution';
import type { RootId } from '../bindings/RootId';
import type { SecretKind } from '../bindings/SecretKind';
import type { Settings } from '../bindings/Settings';

/**
 * Every backend command, keyed by its Tauri command name. Argument objects use the
 * camelCase names Tauri maps onto the Rust parameter names.
 */
export interface Commands {
  add_library_root: (args: { path: string }) => LibraryRoot;
  list_library_roots: () => LibraryRoot[];
  remove_library_root: (args: { rootId: RootId }) => null;
  rescan_library_root: (args: { rootId: RootId }) => null;
  list_photos: (args: { filter: PhotoFilter }) => PhotoSummary[];
  list_days: () => DaySummary[];
  get_photo: (args: { photoId: PhotoId }) => PhotoDetail;
  set_photo_status: (args: { photoIds: PhotoId[]; status: PickStatus }) => null;
  set_photo_rating: (args: { photoId: PhotoId; rating: number }) => null;
  get_preview_path: (args: { photoId: PhotoId }) => string;
  list_groups: () => GroupSummary[];
  regroup: () => null;
  merge_groups: (args: { groupIds: GroupId[] }) => GroupId;
  split_group: (args: { groupId: GroupId; atPhotoId: PhotoId }) => GroupId;
  move_photos: (args: { photoIds: PhotoId[]; target: GroupId | null }) => GroupId;
  rename_group: (args: { groupId: GroupId; name: string }) => null;
  set_group_hidden: (args: { groupId: GroupId; hidden: boolean }) => null;
  get_recipe: (args: { photoId: PhotoId }) => EditRecipe;
  save_recipe: (args: { photoId: PhotoId; recipe: EditRecipe }) => null;
  export_photo: (args: { photoId: PhotoId }) => string;
  get_render_preview: (args: { photoId: PhotoId; aspect: Aspect | null }) => string;
  suggest_straighten: (args: { photoId: PhotoId }) => number | null;
  list_drafts: () => Draft[];
  create_draft: (args: { title: string; aspect: Aspect; photoIds: PhotoId[] }) => Draft;
  update_draft: (args: { draftId: DraftId; patch: DraftPatch }) => Draft;
  set_draft_items: (args: { draftId: DraftId; photoIds: PhotoId[] }) => Draft;
  delete_draft: (args: { draftId: DraftId }) => null;
  set_draft_location: (args: { draftId: DraftId; locationId: LocationId | null }) => Draft;
  list_locations: () => PostLocation[];
  add_location: (args: { link: string; name: string }) => PostLocation;
  delete_location: (args: { locationId: LocationId }) => null;
  enqueue_draft: (args: { draftId: DraftId }) => JobSummary;
  list_jobs: () => JobSummary[];
  approve_publish: (args: { jobId: JobId }) => JobSummary;
  cancel_job: (args: { jobId: JobId }) => JobSummary;
  retry_job: (args: { jobId: JobId }) => JobSummary;
  resolve_review: (args: { jobId: JobId; resolution: ReviewResolution }) => JobSummary;
  instagram_auth_url: () => string;
  instagram_complete_auth: (args: { redirectedUrl: string }) => InstagramStatus;
  instagram_status: () => InstagramStatus;
  instagram_logout: () => InstagramStatus;
  set_secret: (args: { kind: SecretKind; value: string }) => null;
  has_secret: (args: { kind: SecretKind }) => boolean;
  get_settings: () => Settings;
  update_settings: (args: { settings: Settings }) => Settings;
}

export type CommandName = keyof Commands;
export type CommandArgs<K extends CommandName> =
  Parameters<Commands[K]> extends [infer Args] ? Args : undefined;
export type CommandResult<K extends CommandName> = ReturnType<Commands[K]>;

/** Transport the UI talks to: the real Tauri backend or the in-browser fake. */
export interface Backend {
  invoke: <K extends CommandName>(
    command: K,
    ...args: CommandArgs<K> extends undefined ? [] : [CommandArgs<K>]
  ) => Promise<CommandResult<K>>;
  listen: (handler: (event: AppEvent) => void) => Promise<() => void>;
  /** Turns an absolute cache path into a URL an `<img>` can load. */
  fileUrl: (path: string) => string;
  pickFolder: () => Promise<string | null>;
  /** Opens a web page in the system browser, outside the app window. */
  openExternal: (url: string) => Promise<void>;
}
