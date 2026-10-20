# Instagram API with Instagram Login: カルーセル投稿調査メモ

## 1. 確認日・参照元

- 確認日: **2026-10-20**（WebFetch で Meta 公式ドキュメントを取得して確認）
- 参照 URL（本文では `[S1]` のような番号で出典を示す）
  - [S1] Content Publishing: https://developers.facebook.com/docs/instagram-platform/content-publishing/
  - [S2] IG User Media (`POST /<IG_ID>/media`): https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
  - [S3] IG User Media Publish: https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media_publish
  - [S4] IG User Content Publishing Limit: https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit
  - [S5] IG Container: https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-container
  - [S6] Business Login for Instagram: https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login
  - [S7] Access Token reference: https://developers.facebook.com/docs/instagram-platform/reference/access_token
  - [S8] Overview: https://developers.facebook.com/docs/instagram-platform/overview
  - [S9] Create a Meta app with Instagram: https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/create-a-meta-app-with-instagram
  - [S10] Get Started (Instagram Login): https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started.md
  - [S11] Error Codes: https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/error-codes.md
  - [S12] Changelog: https://developers.facebook.com/documentation/instagram-platform/changelog.md
  - [S13] IG Media reference: https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media.md
- 注意: reference ページの多くは Facebook Login（`graph.facebook.com`、`instagram_basic` / `instagram_content_publish`）向けのサンプルを載せている。Instagram Login の場合は host と scope を読み替える必要がある [S2][S3][S5]。

## 2. 方式選定

| 項目                                      | Instagram Login (Business Login for Instagram)                            | Facebook Login for Business                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Facebook Page                             | **不要** [S8]                                                             | 必須（IG professional account を Page に接続する） [S8]                      |
| Host                                      | `graph.instagram.com` [S8][S10]                                           | `graph.facebook.com` [S8]                                                    |
| Token                                     | Instagram User access token [S1]                                          | Facebook User access token                                                   |
| 公開用 scope                              | `instagram_business_basic`, `instagram_business_content_publish` [S1][S6] | `instagram_basic`, `instagram_content_publish`, `pages_read_engagement` [S2] |
| Resumable upload (`rupload.facebook.com`) | 非対応（URL 指定のみ） [S1]                                               | 対応 [S1]                                                                    |

- **Instagram Login を採用する。** 理由は、Page の作成や連携が不要で、単一ユーザーの desktop app には最も手順が少ないため [S8]。対象は Instagram professional account（Business / Creator）に限られる [S8][S10]。
- **API version**: 現行の最新は **`v26.0`**。[S2] に「The lastest API version is: v26.0」とあり、[S1] と [S10] のサンプルも `v26.0` を使っている。Base URL は `https://graph.instagram.com/v26.0/` とする。
  - Changelog [S12] には v26.0 のリリース日が記載されていない（**未確認**）。

## 3. 認証

### 3.1 Authorize [S6]

```
GET https://www.instagram.com/oauth/authorize
  ?client_id=<INSTAGRAM_APP_ID>
  &redirect_uri=<REDIRECT_URI>
  &response_type=code
  &scope=instagram_business_basic,instagram_business_content_publish
  &state=<CSRF_TOKEN>            (任意)
  &force_reauth=true             (任意, 2025-06 追加)
  &enable_fb_login=false         (任意, default true, 2026-02-06 changelog [S12])
```

- `client_id` は **Instagram App ID** を指定する（Facebook App ID とは別の値）[S6]。
- `scope` はカンマ区切り、または URL エンコードした空白区切りで指定する [S6]。
- 旧 scope 名（`business_basic` など）は 2025-01-27 に deprecated になった [S6][S12]。
- 認可 code の有効期限は **1 時間で、使えるのは 1 回だけ** [S6]。
- redirect URI の末尾に付く `#_` は code の一部ではないため、取り除く [S6]。
- redirect URI に HTTPS が必須か、loopback（`http://localhost`）を使えるかは **未確認**。[S9] には記載がなかった。desktop app では実機で検証する必要がある。

### 3.2 Code → short-lived token [S6]

```
POST https://api.instagram.com/oauth/access_token
  form: client_id, client_secret, grant_type=authorization_code, redirect_uri, code
```

- short-lived token は **1 時間** で失効する [S7][S10]。

### 3.3 Short-lived → long-lived [S6][S7]

```
GET https://graph.instagram.com/access_token
  ?grant_type=ig_exchange_token&client_secret=<APP_SECRET>&access_token=<SHORT_TOKEN>
→ { access_token, token_type, expires_in: 5184000 }
```

- long-lived token は **60 日** 有効（`expires_in` = 5184000 秒）[S6][S7]。

### 3.4 Refresh [S6]

```
GET https://graph.instagram.com/refresh_access_token
  ?grant_type=ig_refresh_token&access_token=<LONG_TOKEN>
```

- refresh できる条件:
  - token の発行から **24 時間以上** 経過している
  - token が失効していない
  - ユーザーが `instagram_business_basic` を付与している
- 60 日以内に refresh しないと token は失効し、それ以降は refresh できない [S6]。
- refresh 後の有効期限も 60 日と思われるが、[S6] からは明示的な文言を確認できなかった（**未確認**）。

### 3.5 Dev mode / App Review

- Meta app は **Business type** で作成し、Instagram product の「API setup with Instagram login」を追加する [S9][S10]。
- Instagram account を app role（Instagram tester）として追加し、その account で login する。App Dashboard からも token を発行でき、この token は 60 日有効 [S9][S10]。
- **Standard Access**（default）は「app に role を持つ人だけが使う app」向け。自分の professional account だけを扱うなら Standard Access で足りる [S8]。
- **Advanced Access** は App Review と Business Verification が必要で、他人の account を扱う場合に必要になる [S8]。
- したがって、自分の account だけなら App Review は不要と判断できる。ただし [S9] には「App Review is required before your app can access live data」とも書かれており、dev mode のまま自分の account へ publish できることを明示した記述は見つからなかった（**未確認**）。実機で確認すること。

## 4. 投稿フロー（すべて `https://graph.instagram.com/v26.0`、`access_token` 必須）

0. **IG user id を取得**: `GET /me?fields=user_id,username` [S10]
1. **カルーセルの子 container を作成**（画像ごとに 1 回）[S1][S2]

   ```
   POST /<IG_ID>/media
     image_url=<公開 HTTPS URL の JPEG>
     is_carousel_item=true
     alt_text=<任意, ≤1000 文字>
     user_tags=[{"username":"...","x":0.5,"y":0.5}]   (任意)
   → { id: <CHILD_CONTAINER_ID> }
   ```

   - `image_url` の画像は、**API 呼び出しの時点で公開サーバーから取得できる** 必要がある [S1]。

2. **親（カルーセル）container を作成** [S1][S2]

   ```
   POST /<IG_ID>/media
     media_type=CAROUSEL
     children=<ID1>,<ID2>,...     (2〜10 件)
     caption=<≤2200 文字, hashtag ≤30, @ ≤20>
     location_id=<Page ID>        (任意)
     collaborators=[...]          (任意, ≤3)
   → { id: <CAROUSEL_CONTAINER_ID> }
   ```

   - 単一画像を投稿する場合は、`is_carousel_item` を付けずに `image_url` と `caption` で 1 回呼ぶだけでよい [S1][S2]。

3. **status を polling** [S1][S5]
   - `GET /<CONTAINER_ID>?fields=status_code,status`
   - `status_code` の値: `EXPIRED`（24 時間以内に publish されなかった）、`ERROR`、`FINISHED`（publish 可能）、`IN_PROGRESS`、`PUBLISHED`
   - `ERROR` の場合は `status` に error subcode が入る [S5]。
   - 推奨は「**1 分に 1 回、最大 5 分**」[S1]。画像だけなら短い間隔でも実用上は問題ないと思われるが、間隔に関する公式記述は上記のみ。
4. **Publish** [S1][S3]
   - `POST /<IG_ID>/media_publish?creation_id=<CAROUSEL_CONTAINER_ID>` → `{ id: <IG_MEDIA_ID> }`
   - 部分成功を示す response field がある。`config_issue`（`CAPTION_NOT_ATTACHED` / `USER_TAGGING_FAILURE`）と `caption_add_on_attachment_status` は「error ではなく reconcile のシグナル」として扱う [S3]。
5. **Permalink を取得** [S13]
   - `GET /<IG_MEDIA_ID>?fields=id,permalink,shortcode,timestamp,media_type`
   - 子要素（album 内の写真）からは `permalink` を取得できない [S13]。
   - [S13] によると、`caption` field の読み取りは Facebook Login 専用とされている（投稿時の `caption` 指定は可能）。

## 5. 制限

| 項目                 | 値                                                                                       | 出典          |
| -------------------- | ---------------------------------------------------------------------------------------- | ------------- |
| カルーセル最大件数   | **10**（画像・動画・混在）。最小 2 件。範囲外は error 2207028                            | [S1][S2][S11] |
| 画像形式             | **JPEG のみ**（MPO / JPS は不可）                                                        | [S1][S2]      |
| ファイルサイズ       | **最大 8 MB**（超過時は 36000/2207004 "8 MiB"）                                          | [S2][S11]     |
| Aspect ratio         | **4:5 〜 1.91:1**（範囲外は 36003/2207009）                                              | [S2][S11]     |
| カルーセル内の比率   | 全画像が 1 枚目の比率で crop される（default 1:1）                                       | [S1]          |
| 幅                   | 最小 320 px（未満は拡大）、最大 1440 px（超過は縮小）                                    | [S2]          |
| Color space          | sRGB（それ以外は変換される）                                                             | [S2]          |
| Caption              | 2200 文字、hashtag 30、@ 20                                                              | [S2][S11]     |
| alt_text             | 1000 文字                                                                                | [S2]          |
| Container の有効期限 | **24 時間**                                                                              | [S1][S2][S5]  |
| 投稿数の上限         | 24 時間の移動窓で制限。カルーセルは 1 投稿として数える。**記述が食い違っている（下記）** | [S1][S3][S4]  |
| API 呼び出し数       | Business Use Case rate limit: 24 時間あたり `4800 × impressions` 回                      | [S8]          |

- **投稿数上限の不一致**:
  - [S1] の Rate limit 節は **100** posts / 24h。
  - [S1] の carousel 節、[S3]、[S4] の例（`quota_total: 50`）は **50**。
  - 実装では固定値を持たず、`GET /<IG_ID>/content_publishing_limit?fields=quota_usage,config` の `config.quota_total` を正とする [S4]。
- カルーセル最大 20 件（アプリ本体の上限）について、API で対応したという公式記述は見つからなかった。API の上限は 10 として扱う。

## 6. 冪等性・重複防止

- [S3] には retry、重複投稿、idempotency key に関する記述が **ない**。
- 公式に読み取れる情報は次のとおり。
  - container の `status_code` が publish 後に `PUBLISHED` に変わる [S5]。
  - `media_publish` が media id を返さない場合は status_code を確認するよう案内されている [S1]。
  - 2207008（container が見つからない、または失効）は「30 秒〜2 分後に 1〜2 回 retry」が推奨されている [S11]。
- **推奨手順**（`media_publish` が timeout した場合や network error で結果が不明な場合）:
  1. 同じ `creation_id` の container について `GET /<CONTAINER_ID>?fields=status_code` を確認する。`PUBLISHED` なら成功とみなし、retry しない。
  2. 補助的に `content_publishing_limit` の `quota_usage` が増えたかを見る。また `GET /<IG_ID>/media?fields=id,permalink,timestamp&limit=5` で直近の投稿の timestamp を照合する。
     - `GET /<IG_ID>/media` の一覧 API の詳細は今回の参照範囲では **未確認**。
  3. `FINISHED` のままなら、同じ `creation_id` で retry する。
     - publish 済みの container を再度 publish したときの挙動は **未確認**。
  4. `EXPIRED` / `ERROR` なら、子 container から作り直す。
- アプリ側でも、container id と publish 試行の状態を永続化しておき、再起動後に二重 publish しないようにする。

## 7. 位置情報・alt_text・user_tags

| 項目              | カルーセル子                  | カルーセル親           | 出典          |
| ----------------- | ----------------------------- | ---------------------- | ------------- |
| `location_id`     | **非対応**                    | 対応（Page ID を指定） | [S2]          |
| `caption`         | **非対応**                    | 対応                   | [S2]          |
| `alt_text`        | **対応**（image のみ、≤1000） | 記載なし               | [S1][S2][S12] |
| `user_tags`       | 画像では対応（x / y 必須）    | 記載なし               | [S2]          |
| `collaborators`   | —                             | 対応（≤3）             | [S2]          |
| `is_ai_generated` | 非対応                        | 対応                   | [S1][S2][S12] |

- `location_id` は Facebook Page の ID（location data を持つもの）を指定する [S2]。Instagram Login で Page を検索する手段があるかは **未確認**。
- `user_tags` が子要素に付かなかった場合、`media_publish` の response に `config_issue=USER_TAGGING_FAILURE` が返る [S3]。

## 8. 実装メモ（Rust `InstagramPublisher`）

### Endpoint 一覧

| 用途           | Method        | URL                                                                                            |
| -------------- | ------------- | ---------------------------------------------------------------------------------------------- |
| Authorize      | GET (browser) | `https://www.instagram.com/oauth/authorize`                                                    |
| Code 交換      | POST          | `https://api.instagram.com/oauth/access_token`                                                 |
| Long-lived 化  | GET           | `https://graph.instagram.com/access_token`                                                     |
| Refresh        | GET           | `https://graph.instagram.com/refresh_access_token`                                             |
| 自 account     | GET           | `https://graph.instagram.com/v26.0/me?fields=user_id,username`                                 |
| Container 作成 | POST          | `https://graph.instagram.com/v26.0/<IG_ID>/media`                                              |
| Status         | GET           | `https://graph.instagram.com/v26.0/<CONTAINER_ID>?fields=status_code,status`                   |
| Publish        | POST          | `https://graph.instagram.com/v26.0/<IG_ID>/media_publish`                                      |
| Quota          | GET           | `https://graph.instagram.com/v26.0/<IG_ID>/content_publishing_limit?fields=quota_usage,config` |
| Permalink      | GET           | `https://graph.instagram.com/v26.0/<MEDIA_ID>?fields=permalink,timestamp`                      |

### 実装上の推奨

- **事前 validation**（API を呼ぶ前にアプリ側で確認する）:
  - 画像: JPEG、sRGB、8 MB 以下、幅 320〜1440 px、aspect ratio 4:5〜1.91:1
  - 件数: 2〜10 件
  - Caption: 2200 文字、hashtag 30、@ 20
  - 全画像の aspect ratio は揃えておくのが望ましい。1 枚目の比率で crop されるため [S1]。
- **画像 hosting**: Instagram Login では upload API がなく、`image_url` に公開 URL を渡すしかない [S1]。desktop app では、一時的な公開 hosting（署名付き URL など）を用意する必要がある。
- **Token 管理**:
  - long-lived token を OS keychain に保存し、`expires_at` も記録する。
  - 起動時に残り日数を確認し、発行から 24 時間以上経過していれば refresh する（例: 残り 7 日を切った時点や、毎回起動時）。
  - `client_secret` を使う処理は「server-side のみで行うこと」とされている [S7]。desktop app に secret を埋め込む形は推奨されない点に留意する（単一ユーザーの個人用途なら許容範囲かを判断する）。
- **投稿前の quota 確認**: `content_publishing_limit` を呼び、`quota_usage >= config.quota_total` なら投稿を中止する。

### Error 処理 [S11]

| code / subcode        | 意味                           | 対応                                                |
| --------------------- | ------------------------------ | --------------------------------------------------- |
| 9004 / 2207052        | media URI を fetch できない    | URL の公開状態を確認。retry するなら URL を作り直す |
| 9007 / 2207027        | まだ publish できない          | status が `FINISHED` になるまで待って retry         |
| -2 / 2207003          | download timeout               | retry                                               |
| -2 / 2207020          | media expired                  | container を作り直す                                |
| -1 / 2207001, 2207032 | server error / 作成失敗        | backoff して retry                                  |
| 24 / 2207008          | container が見つからない・失効 | 30 秒〜2 分後に 1〜2 回 retry、だめなら作り直す     |
| 24 / 2207006          | media not found（権限・token） | token を確認して作り直す                            |
| 9 / 2207042           | 1 日の投稿上限に到達           | 翌日まで待つ。retry しない                          |
| 4 / 2207051           | spam 判定                      | retry しない。ユーザーに通知                        |
| 25 / 2207050          | account の制限・checkpoint     | ユーザーに Instagram アプリでの対応を促す           |
| 100 / 2207028         | カルーセルの件数が範囲外       | 2〜10 件にする                                      |
| 100 / 2207023         | 未知の media type              | 入力を修正                                          |
| 36000 / 2207004       | 8 MiB 超過                     | 再圧縮                                              |
| 36001 / 2207005       | 非対応の画像形式               | JPEG に変換                                         |
| 36003 / 2207009       | aspect ratio が範囲外          | crop                                                |
| 36004 / 2207010       | caption 超過                   | 短縮                                                |

- token 失効（code 190 など）、および Graph API 共通の rate limit error（code 4 / 17 / 32 / 613 など）は、[S11] の content publishing 表には載っていない（**未確認**）。HTTP 400 系で `error.code == 190` が返った場合は再認証に誘導する、という汎用処理を入れておく。
