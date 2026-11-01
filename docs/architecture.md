# Architecture

pictax is a single-user Tauri 2 desktop app. The Rust backend owns all state and every file operation. The React frontend renders and edits that state through typed IPC commands. Source photos are only ever read.

```text
Finder folder (read-only)
  └─ library: walk → fingerprint → EXIF → thumbnail + dHash + sharpness ─┐
                                                                          ▼
                                               SQLite (app data dir) + cache dir
                                                                          │
  grouping: time gap / GPS distance / dHash ──► photo_group, photo.group_id
  selection: photo.status, photo.rating
  edit: edit_recipe (JSON EditRecipe) ──► preview (TS canvas) / render (Rust)
  draft: draft + draft_item (ordered), location (Instagram location history)
  publish: publish_job state machine
     Queued → Rendering → Staging → Preparing → AwaitingApproval
            → (explicit approve) → Publishing → Published
     any step error → Failed (retry resumes)   unknown publish outcome → NeedsReview
```

## Modules

The modules are organised by domain, and each holds pure logic plus a thin `commands.rs` adapter.

| Module     | Owns                                                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `library`  | Library roots, scanning, EXIF extraction, thumbnails and previews, pick status and rating.                                                                                   |
| `grouping` | The clustering algorithm and the manual operations: merge, split, move and rename.                                                                                           |
| `edit`     | `EditRecipe`, the geometry (quarter turns, straightening with cover scaling, normalized crop), the colour LUT, JPEG rendering, and the tilt estimate behind auto straighten. |
| `draft`    | Drafts, item order, validation against Instagram limits, and the frozen snapshot used by jobs.                                                                               |
| `publish`  | The job state machine, the background worker, and the `Renderer`, `Stager` and `Publisher` seams with their mock and real implementations.                                   |
| `settings` | User settings, stored as JSON in the `setting` table.                                                                                                                        |
| `imaging`  | Decoding: the `image` crate for JPEG, PNG and TIFF, and macOS `sips` for HEIC and RAW.                                                                                       |
| `events`   | One `app-event` channel. Domain code emits through the `EventSink` trait.                                                                                                    |

## Key decisions

- **One group per photo.** A photo is in at most one group, so membership is `photo.group_id` rather than a join table. The schema cannot represent a photo in two groups.
- **Manual groups survive regrouping.** Any manual edit marks the group `manual`. `regroup` rebuilds only `auto` groups, from photos that are not in a manual group.
- **Rust owns the IPC types.** The types are generated into `src/bindings/` by ts-rs, and CI fails when the generated files are stale. IDs are branded in TypeScript.
- **Preview and export use the same math.** Colour math is defined in `edit/color.rs`. `src/lib/color.ts` ports it, and both are tested against `src-tauri/tests/fixtures/color-vectors.json`. Geometry follows the same rule.
- **HEIC and RAW decode through `sips`.** It ships with macOS and uses the system ImageIO codecs, so nothing native has to be bundled. A RAW file decodes as ImageIO's default rendering.
- **Jobs snapshot the draft.** `enqueue_draft` freezes the caption, location, aspect, items, source paths and recipes into `snapshot_json`. Editing the draft afterwards changes nothing in flight.
- **Each step converges.** Every step writes its outputs to `progress_json` before the job advances. A step only does the work its progress record lacks. Staging keys are content-addressed, so a re-upload overwrites the same object.
- **Publishing is never retried blindly.** The state moves to `Publishing` and is persisted before `media_publish` is called. After a crash or timeout, recovery checks the container status. If the container is not `PUBLISHED`, the job goes to `NeedsReview` for a human to resolve.
- **Publishing needs approval.** Jobs stop at `AwaitingApproval`. Only `approve_publish`, triggered from a confirmation dialog showing the caption, location, item count and cover, starts publishing.
- **Secrets live in the macOS keychain.** That covers the Instagram client secret, the access token and the R2 secret key, all stored through the `keyring` crate. Settings JSON holds identifiers only.
- **No official SDK for Instagram.** The Instagram client is hand-written on `reqwest` against `graph.facebook.com`, signing in through Unified login (Facebook Login for Business with a `config_id`), because new Meta apps can no longer use Instagram Login. Its business system user token never expires, so nothing refreshes it. Meta's Business SDKs do not ship for Rust. R2 staging uses the official `aws-sdk-s3`.

## Data

The schema lives in `src-tauri/migrations/`, applied by `rusqlite_migration` at startup.

Cache layout under the app cache dir:

| Path                              | Contents                          |
| --------------------------------- | --------------------------------- |
| `thumbs/<fingerprint>.jpg`        | 512px thumbnails                  |
| `previews/<fingerprint>-2048.jpg` | Editor and compare proxies        |
| `previews/<photo>-<key>-540.jpg`  | Edited renders for the composer   |
| `renders/`                        | Exported JPEGs                    |
| `mock-staging/`                   | Assets "uploaded" by `MockStager` |

## Frontend

- `src/api/backend.ts` is the typed command contract.
- `tauri-backend.ts` implements it over IPC.
- `fake-backend.ts` implements it in memory, so `pnpm dev` and Playwright run in a plain browser.
