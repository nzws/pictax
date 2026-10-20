# pictax

A local-first macOS desktop app that indexes a folder of camera photos, groups similar shots, lets you pick and lightly edit the best ones, and publishes carousel posts to Instagram. The product spec is `docs/instagram_photo_workflow_spec.md`. Verified Instagram API facts are in `docs/instagram-api.md`, and the system design is in `docs/architecture.md`.

## Stack

- Tauri 2 shell. The Rust backend lives in `src-tauri/`, and the React 19 + TypeScript frontend in `src/`.
- SQLite through `rusqlite`. Migrations are in `src-tauri/migrations/` and run at startup.
- Toolchain versions are pinned in `mise.toml`. Run `mise install` once. In shells where mise is not activated, which includes git hooks and agents, prefix commands with `mise x --`.

## Commands

| Task                                       | Command         |
| ------------------------------------------ | --------------- |
| Run the app                                | `pnpm app`      |
| Run the frontend only, with a fake backend | `pnpm dev`      |
| E2E against the fake backend               | `pnpm test:e2e` |
| Run every gate CI runs                     | `pnpm check`    |
| Regenerate the TS types from Rust          | `pnpm bindings` |
| Format everything                          | `pnpm format`   |

`pnpm check` runs oxfmt, tsc, oxlint (type-aware), vitest, clippy and cargo test. A change is done only when it passes.

## Rules

- **Never write to source photos.** Generated files go under the app cache dir (`AppPaths`).
- **Rust owns the IPC types.** Types that cross IPC are Rust structs deriving `ts_rs::TS`. Regenerate them with `pnpm bindings`, which runs cargo from `src-tauri/` so that `.cargo/config.toml` applies. Commit the raw ts-rs output: `src/bindings/` is excluded from oxfmt, so `cargo test` never dirties the tree. Never edit `src/bindings/` by hand. CI fails when the bindings are stale.
- **Adding a command touches three places.** Register it in `generate_handler!` (`src-tauri/src/lib.rs`), declare it in `Commands` (`src/api/backend.ts`), and implement it in the fake backend (`src/api/fake/`). `src/api/command-registry.test.ts` fails when the first two disagree, and tsc fails when the fake is missing it.
- **Migrations are append-only.** Add the next numbered file in `src-tauri/migrations/` and list it in `db.rs`. When parallel branches each add one, renumber at merge time.
- **IDs are branded newtypes** (`PhotoId`, `GroupId`, …, in `src-tauri/src/ids.rs`). Do not pass raw numbers.
- **Validate at the boundary.** Command handlers parse and validate their input, as in `EditRecipe::validate`. Domain functions trust their types.
- **Keep commands thin.** Each domain module (`library`, `grouping`, `edit`, `draft`, `publish`) holds pure logic plus a `commands.rs` that only adapts it to Tauri. Domain code emits events through the `EventSink` trait, never through Tauri directly, so it can be tested headless with `RecordingSink`.
- **Publishing is a state machine** (`publish::JobState`). Each step reads `JobProgress`, does only the missing work, and persists before it moves on. Never retry `Publishing` automatically. An unknown outcome goes to `NeedsReview`.
- **Instagram only publishes on explicit approval.** Nothing calls `media_publish` except the `approve_publish` path. Development uses `PublisherKind::Mock`.
- **Secrets live in the macOS keychain.** Never put them in SQLite, settings JSON or logs.
- **Lint strictness is intentional.** Clippy runs `pedantic` + `nursery` and denies `unwrap`, `expect`, `panic` and indexing outside tests. oxlint enables every non-nursery category. Fix the code rather than disabling a rule. If a rule truly does not fit, turn it off in config with a reason, not inline.
- **UI copy is labels, not narration.** Write UI text as formal written Japanese (書き言葉): noun phrases or short 「〜します」 sentences. Do not narrate what the app does (「〜自動的にグループに分けます」「〜しましょう」). Add explanatory text only where a wrong action is likely or irreversible, such as unknown publish outcomes, delete confirmation, or what the mock publisher does.
- **Shortcuts live in one table.** `SHORTCUTS` in `src/app/shortcuts.ts` holds every key: screens bind it with `useShortcuts`, the shortcut sheet and the guide print it, and a control for the same action passes `shortcut` so its label reads `採用 (P)`. Never write a key into a label or bind a key outside the table. The first-launch guide (`src/features/help/`) is the one place for explanatory copy; keep it 書き言葉 too.
- **Name TS files in kebab-case** and use named exports only.
- **Preview must match export.** The colour math (`src/lib/color.ts`) and geometry (`src/lib/geometry.ts`) mirror `edit/color.rs` and `edit/geometry.rs`. The colour side is pinned by `src-tauri/tests/fixtures/color-vectors.json`. Apply geometry first and colour second, as the export does.
- **Review milestones with Codex.** Run `.audit/reviews/codex-review.sh <base-sha> <out.md> "<focus>"` (read-only `codex exec`) after a feature merges. Fix confirmed findings with a regression test that fails first.

## Commits

Use Conventional Commits (`feat:`, `fix:`, `chore:`, …), one logical change per commit. Do not GPG-sign them.
