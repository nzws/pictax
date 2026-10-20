# pictax

A local-first macOS desktop app that indexes a folder of camera photos, groups similar shots, lets you pick and lightly edit the best ones, and publishes carousel posts to Instagram. The product spec is `docs/instagram_photo_workflow_spec.md`. Verified Instagram API facts are in `docs/instagram-api.md`, and the system design is in `docs/architecture.md`.

## Stack

- Tauri 2 shell. The Rust backend lives in `src-tauri/`, and the React 19 + TypeScript frontend in `src/`.
- SQLite through `rusqlite`. Migrations are in `src-tauri/migrations/` and run at startup.
- Toolchain versions are pinned in `mise.toml`. Run `mise install` once.

## Commands

| Task                                       | Command         |
| ------------------------------------------ | --------------- |
| Run the app                                | `pnpm app`      |
| Run the frontend only, with a fake backend | `pnpm dev`      |
| Run every gate CI runs                     | `pnpm check`    |
| Regenerate the TS types from Rust          | `pnpm bindings` |
| Format everything                          | `pnpm format`   |

`pnpm check` runs oxfmt, tsc, oxlint (type-aware), vitest, clippy and cargo test. A change is done only when it passes.

## Rules

- **Never write to source photos.** Generated files go under the app cache dir (`AppPaths`).
- **Rust owns the IPC types.** Types that cross IPC are Rust structs deriving `ts_rs::TS`. Regenerate them with `pnpm bindings` and never edit `src/bindings/` by hand. CI fails when the bindings are stale.
- **IDs are branded newtypes** (`PhotoId`, `GroupId`, …, in `src-tauri/src/ids.rs`). Do not pass raw numbers.
- **Validate at the boundary.** Command handlers parse and validate their input, as in `EditRecipe::validate`. Domain functions trust their types.
- **Keep commands thin.** Each domain module (`library`, `grouping`, `edit`, `draft`, `publish`) holds pure logic plus a `commands.rs` that only adapts it to Tauri. Domain code emits events through the `EventSink` trait, never through Tauri directly, so it can be tested headless with `RecordingSink`.
- **Publishing is a state machine** (`publish::JobState`). Each step reads `JobProgress`, does only the missing work, and persists before it moves on. Never retry `Publishing` automatically. An unknown outcome goes to `NeedsReview`.
- **Instagram only publishes on explicit approval.** Nothing calls `media_publish` except the `approve_publish` path. Development uses `PublisherKind::Mock`.
- **Secrets live in the macOS keychain.** Never put them in SQLite, settings JSON or logs.
- **Lint strictness is intentional.** Clippy runs `pedantic` + `nursery` and denies `unwrap`, `expect`, `panic` and indexing outside tests. oxlint enables every non-nursery category. Fix the code rather than disabling a rule. If a rule truly does not fit, turn it off in config with a reason, not inline.
- **Name TS files in kebab-case** and use named exports only.

## Commits

Use Conventional Commits (`feat:`, `fix:`, `chore:`, …), one logical change per commit. Do not GPG-sign them.
