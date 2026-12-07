# pictax

> [!WARNING]
> **Work in progress.** Expect breaking changes and missing features. Not ready for daily use.

A local-first macOS app that turns a folder of camera photos into Instagram carousel posts.

![The library, with similar shots grouped by time](docs/images/library.png)

Your source photos are never modified. Nothing is posted until you approve it.

## Features

**Group and pick.** Similar shots are grouped automatically. Compare them side by side, then keep the best one.

![Comparing two shots side by side](docs/images/compare.png)

**Edit.** Crop to an Instagram aspect ratio, straighten, and adjust exposure, contrast, saturation and colour temperature.

![Cropping and adjusting a photo](docs/images/edit.png)

**Draft and publish.** Order the photos, write the caption, add a location, and preview the post before it goes to the publish queue.

![Writing a caption with a post preview](docs/images/draft.png)

## Requirements

- macOS (HEIC and RAW are decoded with the built-in `sips`)
- [mise](https://mise.jdx.dev/)
- pnpm

## Getting started

```sh
mise install
pnpm install
pnpm app        # run the Tauri app
pnpm dev        # run the UI in a browser with a fake backend
```

Publishing uses a mock publisher by default and makes no Instagram API calls.

## Development

```sh
pnpm check      # oxfmt, tsc, oxlint, vitest, clippy, cargo test
pnpm test:e2e   # Playwright against the fake backend
```

CI runs `pnpm check` and also fails when the generated TypeScript bindings are stale.

## Docs

- [Product spec](docs/instagram_photo_workflow_spec.md)
- [Architecture](docs/architecture.md)
- [Instagram API notes](docs/instagram-api.md)
- [Agent guidelines](AGENTS.md)

## License

[GPL-3.0](LICENSE). The skills under `.agents/skills/` come from [emilkowalski/skills](https://github.com/emilkowalski/skills) and are [MIT-licensed](.agents/skills/LICENSE).
