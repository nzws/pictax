# 場所を Facebook Page の ID で登録する

## 意図

Instagram の場所ページの ID（例 `292995241`）を `location_id` に渡すと、container 作成が `(#100) Param location_id is not a valid location page ID` で失敗した。Graph API が受け付けるのは Facebook Page の ID だけで、`https://www.facebook.com/pages/Old%20Market%20Hall,%20Helsinki/388978234502423/` の `388978234502423` は通る見込み（ユーザー確認）。場所の登録と検索を Facebook の場所ページに切り替える。

## 目標

- Facebook の場所ページのリンクから ID と名前を取り出して保存する。
- 場所の検索ボタンは Facebook の場所ページを Google で探す。

## 非目標・避けること

- Instagram の場所 ID を Facebook Page の ID に変換すること（非公開 API に頼るため）。
- 保存済みの場所をマイグレーションで消すこと。古い Instagram の ID はユーザーが UI から削除する。
- ID を含まないリンク（`facebook.com/HelsinkiCentralStation`）を何らかの方法で解決すること。

## 方式の比較

1. **Facebook Page のリンクを貼る（採用）**：公開 API だけで済む。名前つき URL は ID を含まないので受け付けられない。
2. Instagram の非公式 API で `facebook_places_id` に変換する：手間は少ないが、壊れやすく規約上もグレー。
3. 場所機能を外す：機能が失われる。

## 決めたこと

- 受け付ける形式（scheme・`www.`/`m.`・query の有無は問わない。host は `facebook.com`・`www.facebook.com`・`m.facebook.com`）：
  - `/pages/<名前>/<id>`：`<名前>` を URL デコードしたものを名前の候補にする。
  - `/<名前>-<id>`：末尾の `-<数字>` を ID とし、手前を名前の候補にする。
  - `/profile.php?id=<id>`：名前の候補はない。
  - 数字だけ。
- Instagram の場所リンクは「Instagram の場所 ID は使えません」というエラーで弾く。ID を含まない Facebook の URL は「ID を含むリンクを貼ってください」というエラーにする。
- 検索 URL は `site:facebook.com/pages <語>` にする。
- Rust（`draft/location.rs`）と TS（`lib/location.ts`）のパーサーを同じ挙動に揃え、両方をテストする。
- UI の文言、e2e、`docs/instagram-api.md`、仕様書を更新する。

## 実装者に任せること

- エラー文言の細かい言い回し（書き言葉の範囲で）。
- 名前の候補を作るときの区切り文字の扱い（`-`・`+`・`%20` → 空白）。
