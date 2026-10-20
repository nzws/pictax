# pictax

macOS で、大量の一眼カメラ写真から Instagram のカルーセル投稿を作るためのローカルファーストなデスクトップアプリです。フォルダを読み込み、似た写真をまとめ、ベストショットを選んで軽く編集します。それを投稿セットにまとめ、バックグラウンドで公開準備まで進めます。

- 元の写真ファイルには書き込みません。
- 公開は、確認ダイアログで明示的に承認したときだけ行います。

## 必要なもの

- macOS（HEIC と RAW は、OS 標準の `sips` で読み込みます）
- [mise](https://mise.jdx.dev/)（Rust と Node のバージョンは `mise.toml` で固定しています）
- pnpm

## セットアップ

```sh
mise install
pnpm install
```

## 起動

```sh
pnpm app        # Tauri アプリとして起動
pnpm dev        # ブラウザだけで UI を起動（インメモリの fake backend を使います）
```

開発中は `MockPublisher` が既定で、Instagram への通信は一切行いません。

## テストと品質ゲート

```sh
pnpm check      # oxfmt、tsc、oxlint、vitest、clippy、cargo test をまとめて実行
pnpm test:e2e   # fake backend に対する Playwright の E2E
```

lefthook で、pre-commit に format と lint、pre-push に `pnpm check` を設定しています。CI も同じ `pnpm check` を実行し、加えて ts-rs のバインディングが最新かを検証します。

## ドキュメント

- `docs/instagram_photo_workflow_spec.md`：製品仕様
- `docs/architecture.md`：設計と主な判断
- `docs/instagram-api.md`：Instagram API with Instagram Login について確認した事実と制限
- `AGENTS.md`：コーディングエージェント向けの規約
