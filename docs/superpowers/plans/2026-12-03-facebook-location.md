# Facebook Page Location Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 場所の登録を Instagram の場所リンクから Facebook の場所ページのリンクに切り替え、Google 検索も Facebook の場所ページ向けにする。

**Architecture:** パーサーは Rust（`draft/location.rs`、`add_location` が使う）と TS（`lib/location.ts`、フォームと fake backend が使う）の 2 つがあり、同じ挙動に揃える。保存形式・DB・IPC 型は変えない。

**Tech Stack:** Rust（`reqwest::Url`）、TypeScript、React、vitest、Playwright。

**Spec:** `docs/superpowers/specs/2026-12-03-facebook-location-design.md`

## Global Constraints

- 受け付ける host は `facebook.com`・`www.facebook.com`・`m.facebook.com`、scheme は `http`/`https`（省略可）。query と fragment は無視する。
- 受け付ける形式：`/pages/<名前>/<id>`、`/<名前>-<id>`、`/<id>`、`/profile.php?id=<id>`、数字だけ。
- 名前の候補：URL デコード後、`-` と `+` を空白にして空白を詰め、100 文字で切る（`NAME_MAX_CHARS`）。
- 検索 URL：`https://www.google.com/search?q=site:facebook.com/pages <語>`。
- UI 文言は書き言葉。エラー文言（TS、fake も同じ）：
  - Instagram の場所リンク → `Instagram の場所 ID は使えません。Facebook の場所ページのリンクを貼り付けてください`
  - ID を含まない facebook.com の URL → `ID を含むリンクを貼り付けてください`
  - その他 → `Facebook の場所ページのリンクではありません`
- ラベル `Facebook の場所ページのリンク`、placeholder `https://www.facebook.com/pages/…`、ダイアログ説明 `Facebook の場所ページのリンクを貼り付けます。`
- 保存済みの場所は消さない（マイグレーションなし）。

## Review Focus

- ユーザーが実際に貼った `https://www.facebook.com/pages/Old%20Market%20Hall,%20Helsinki/388978234502423/#`（末尾の `/#`）が通り、名前の候補が `Old Market Hall, Helsinki` になる。Task 1・2 のケースに入れる。
- `?ref=...` などの query つき（`facebook.com/Old-Market-Hall-388978234502423/?ref=page_internal`）。Task 1・2。
- `facebook.com.evil.example/pages/x/1` のような偽 host。Task 1・2 の拒否ケース。
- `/pages/<名前>` だけで ID がない URL、名前つき URL（`facebook.com/HelsinkiCentralStation`）は「ID を含む」エラーになる。Task 2 で文言まで確かめる。
- 数字だけの入力（以前の UI 手順で `388978234502423` を登録済み）が引き続き通る。Task 1・2。

---

### Task 1: Rust のパーサーを Facebook Page 向けにする

**Files:**

- Modify: `src-tauri/src/draft/location.rs`（module doc、`invalid_link`、`parse_link`、`slug_to_name`、tests）

**Interfaces:**

- Produces: `pub fn parse_link(raw: &str) -> AppResult<LocationLink>`（シグネチャ不変）。失敗はすべて `AppError::Invalid`。メッセージは英語で 3 種類（`"Instagram location ids are not Facebook Page ids"`・`"link has no Facebook Page id"`・`"not a Facebook place link"`）。

- [ ] **Step 1: tests を書き換える**

`parses_location_links` のケースを次に置き換える（`(raw, id, name)`）：

```rust
("https://www.facebook.com/pages/Old%20Market%20Hall,%20Helsinki/388978234502423/#", "388978234502423", Some("Old Market Hall, Helsinki")),
("facebook.com/pages/Cafe-Aalto/123?ref=br_rs", "123", Some("Cafe Aalto")),
("https://m.facebook.com/Old-Market-Hall-388978234502423/?ref=page_internal", "388978234502423", Some("Old Market Hall")),
("https://www.facebook.com/%E3%82%AB%E3%83%95%E3%82%A7-1234/", "1234", Some("カフェ")),
("https://www.facebook.com/profile.php?id=100064", "100064", None),
("https://www.facebook.com/388978234502423", "388978234502423", None),
("388978234502423", "388978234502423", None),
```

`rejects_other_links` は次（すべて `Err(AppError::Invalid(_))`）：`""`、`"https://www.instagram.com/explore/locations/213385402/cafe-aalto/"`、`"https://www.facebook.com/HelsinkiCentralStation"`、`"https://www.facebook.com/pages/Cafe-Aalto"`、`"https://www.facebook.com/profile.php"`、`"https://www.facebook.com.evil.example/pages/x/1"`、`"ftp://www.facebook.com/pages/x/1"`、`"https://maps.google.com/?q=cafe"`。

`bad_percent_encoding_drops_only_the_name` は `https://www.facebook.com/pages/%E3%8/1234/` で id `1234`・名前 `None`。`typed_name_wins_and_slug_fills_in` は入力を `facebook.com/pages/cafe-aalto/1` に変える（期待値 `cafe aalto` は同じ）。

- [ ] **Step 2: 失敗を確かめる**

Run: `cd src-tauri && mise x -- cargo test draft::location`
Expected: `parses_location_links` などが FAIL。

- [ ] **Step 3: `parse_link` を実装する**

空でない path segment の列で分岐する：`["pages", name, id, ..]`、`["profile.php"]` は query の `id`、`[one]` は全部数字なら id のみ、`<name>-<digits>` なら `rsplit_once('-')`。instagram.com 系の host は専用のエラー、facebook.com 系で上に当たらなければ「ID なし」エラー。`slug_to_name` は `+` も空白にする。module doc を Facebook Page の ID に書き換える。

- [ ] **Step 4: 通ることを確かめる**

Run: `cd src-tauri && mise x -- cargo test draft::location && mise x -- cargo clippy --all-targets -- -D warnings`
Expected: PASS、警告なし。

- [ ] **Step 5: Commit** — `fix(location): read the Facebook Page id instead of the Instagram location id`

### Task 2: TS のパーサーと検索 URL、fake backend

**Files:**

- Modify: `src/lib/location.ts`、`src/lib/location.test.ts`、`src/api/fake/fake-locations.ts:39`

**Interfaces:**

- Produces:
  - `parseLocationLink(raw: string): LocationLink | null`（シグネチャ不変、Task 1 と同じ規則）
  - `locationLinkError(raw: string): string | null`：空文字か読めるときは `null`、それ以外は Global Constraints の 3 文言のどれか。
  - `locationSearchUrl(query: string): string`：`site:facebook.com/pages <語>`。

- [ ] **Step 1: tests を書き換える**

`parseLocationLink` の `it.each` を Task 1 と同じ受け付け・拒否ケースにする（名前なしは `null`）。追加：

```ts
describe('locationLinkError', () => {
  it.each([
    ['', null],
    ['388978234502423', null],
    [
      'https://www.instagram.com/explore/locations/213385402/cafe-aalto/',
      'Instagram の場所 ID は使えません。Facebook の場所ページのリンクを貼り付けてください',
    ],
    ['https://www.facebook.com/HelsinkiCentralStation', 'ID を含むリンクを貼り付けてください'],
    ['https://maps.google.com/?q=cafe', 'Facebook の場所ページのリンクではありません'],
  ])('%j → %j', (raw, error) => {
    expect(locationLinkError(raw)).toBe(error);
  });
});
```

`locationSearchUrl` の期待値を `'site:facebook.com/pages カフェ アアルト'` にする。

- [ ] **Step 2: 失敗を確かめる**

Run: `mise x -- pnpm vitest run src/lib/location.test.ts`
Expected: FAIL。

- [ ] **Step 3: 実装する**

`parseLocationLink` と `locationLinkError` は内部の 1 関数（結果が link か理由）を共有する。`fake-locations.ts` は `fail('invalid', locationLinkError(link) ?? …)` で同じ文言を返す。

- [ ] **Step 4: 通ることを確かめる**

Run: `mise x -- pnpm vitest run src/lib/location.test.ts`
Expected: PASS。

- [ ] **Step 5: Commit** — `fix(location): parse Facebook place links and search for them on Google`

### Task 3: 追加ダイアログの文言と UI テスト・e2e

**Files:**

- Modify: `src/features/composer/add-location-dialog.tsx`、`src/features/composer/location-field.test.tsx`、`e2e/vertical-slice.spec.ts:66-69`

**Interfaces:**

- Consumes: Task 2 の `locationLinkError`。

- [ ] **Step 1: tests を書き換える**

`location-field.test.tsx`：textbox 名を `Facebook の場所ページのリンク` に、`LINK` を `https://www.facebook.com/pages/cafe-aalto/213385402/` に、136 行目を `https://www.facebook.com/pages/helsinki-cathedral/1/` に、検索 URL の期待値を `site:facebook.com/pages アアルト` にする。「refuses」テストは Instagram の場所リンクを貼り、alert が Instagram 用の文言になることを確かめる。e2e は名前と URL を `https://www.facebook.com/pages/helsinki-cathedral/213385402/` にする。

- [ ] **Step 2: 失敗を確かめる**

Run: `mise x -- pnpm vitest run src/features/composer/location-field.test.tsx`
Expected: FAIL（textbox が見つからない）。

- [ ] **Step 3: ダイアログを直す**

`linkIssue = locationLinkError(link)`。ラベル・placeholder・説明・doc comment を Global Constraints のとおりにする。

- [ ] **Step 4: 通ることを確かめる**

Run: `mise x -- pnpm vitest run src/features/composer && mise x -- pnpm test:e2e`
Expected: PASS。

- [ ] **Step 5: Commit** — `fix(composer): ask for the Facebook place page link`

### Task 4: docs と全体チェック

**Files:**

- Modify: `docs/instagram-api.md:204-206`、`docs/instagram_photo_workflow_spec.md:148`

- [ ] **Step 1: docs を直す**

`instagram-api.md`：206 行目を「Instagram の場所 ID は `(#100) Param location_id is not a valid location page ID` で拒否された（実機確認、2026-12-03）。Facebook の場所ページ（`facebook.com/pages/<名前>/<id>`）の `<id>` は通る（実機確認）」に置き換え、pictax はそのリンクから ID を取り出すと書く。仕様書 148 行目の手順と検索語を Facebook の場所ページに合わせる。

- [ ] **Step 2: 全体チェック**

Run: `mise x -- pnpm check`
Expected: すべて PASS。

- [ ] **Step 3: Commit** — `docs: register places by Facebook Page id`
