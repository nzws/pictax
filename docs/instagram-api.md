# Instagram API（Unified login）: カルーセル投稿調査メモ

## 1. 確認日・参照元

- 確認日: **2026-10-20**（WebFetch で Meta 公式ドキュメントを取得して確認）。認証まわり（2〜3 章）は **2026-11-01** に実機で確認し直した。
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
  - [S14] Postiz #2350（新しいアプリでは Unified login が強制される）: https://github.com/gitroomhq/postiz-app/issues/2350
  - [S15] OpenPost #495 / OpenReply #104（`config_id` と SYSTEM_USER token）: https://github.com/getopenpost/openpost/issues/495, https://github.com/diwenne/openreply/issues/104
  - [S16] maheshatisfy/instagram_login（`/me/assigned_instagram_accounts` によるアカウント特定）: https://github.com/maheshatisfy/instagram_login/blob/main/instagram_api.py
- 注意: 4 章以降の投稿 API は、Instagram Login 向けの記述（`graph.instagram.com`）をもとに調べた。Unified login では host を `graph.facebook.com` に読み替える。reference ページの多くは、もともと `graph.facebook.com` 向けのサンプルを載せている [S2][S3][S5]。

## 2. 方式選定

**Unified login（API setup with Unified login）を採用する。** 2026-11-01 に作成した新しい Meta アプリでは、App Dashboard に「Instagram ログインによる API 設定は、新しいアプリでは利用できません。代わりに、アプリは統合ログインを使用した API 設定を使用します」と表示され、Instagram Login（`instagram.com/oauth/authorize`）は選べなかった。他のプロジェクトも同じ状況を報告している [S14][S15]。

| 項目                   | Unified login（採用）                                         | 旧 Instagram Login（新しいアプリでは使えない）        |
| ---------------------- | ------------------------------------------------------------- | ----------------------------------------------------- |
| Login dialog           | `https://www.facebook.com/v26.0/dialog/oauth` + `config_id`   | `https://www.instagram.com/oauth/authorize` + `scope` |
| `client_id`            | Meta アプリの App ID（Facebook App ID）                       | Instagram App ID                                      |
| Host                   | `graph.facebook.com`                                          | `graph.instagram.com`                                 |
| Token                  | business system user token（`SYSTEM_USER`）。**無期限**       | Instagram User token。60 日で、refresh が必要         |
| ログインするアカウント | Instagram アカウントで可。Facebook アカウントは不要           | Instagram アカウント                                  |
| Facebook Page          | 不要                                                          | 不要                                                  |
| 前提                   | アプリにビジネスポートフォリオを紐付ける。IG はプロアカウント | IG はプロアカウント                                   |

- 以下で「**実機確認**」と書いた項目は、2026-11-01 に pictax の開発用アプリで実際に API を呼び出して確かめた結果。アプリは Business type で、Instagram テスターを登録済み、App Review は受けていない。
- 開発者（アプリを作る人）は、Facebook アカウントで Meta for Developers に登録する必要がある。投稿する Instagram アカウントを、その Facebook アカウントとリンクする必要はない。
- **API version**: `v26.0` を使う。

## 3. 認証

### 3.1 Meta アプリの設定（実機確認）

1. Business type のアプリを作成し、ユースケースに Instagram API を追加する。
2. 「API setup with Unified login」でビジネスポートフォリオを紐付ける。未設定だと "Business portfolio selection is mandatory" と表示され、先に進めない。
3. 同じ画面でリダイレクト URL を登録し、表示される **設定 ID**（`config_id`）を控える。既定の設定には、`instagram_basic` と `instagram_content_publish` のほかに `ads_management` なども含まれる。
4. 「アプリの役割 → 役割」で、投稿用アカウントを **Instagram テスター** に追加する。追加したら、`https://www.instagram.com/accounts/manage_access/` の「テスターへの招待」で承認する。「テストユーザー」画面は架空の Facebook アカウントを作る場所なので、ここではない。
5. 「アプリの設定 → 詳細設定 → ネイティブアプリまたはデスクトップアプリですか？」を **いいえ** にする。「はい」のままだと、code の交換が `"The request is invalid because the app is configured as a desktop app"`（code 1）で拒否される。pictax は app secret をアプリに埋め込まず、各自の keychain に置く。そのため、secret を使って交換しても問題ない。

### 3.2 Authorize（実機確認）

```
GET https://www.facebook.com/v26.0/dialog/oauth
  ?client_id=<APP_ID>
  &config_id=<CONFIG_ID>
  &redirect_uri=<REDIRECT_URI>
  &response_type=code
  &override_default_response_type=true
  &state=<CSRF_TOKEN>
```

- `scope` は送らない。権限と token の種類は、`config_id` の設定で決まる [S15]。
- dialog には、Facebook と Instagram のどちらのアカウントでもログインできる。中継 URL の state に `login_options: ["FB","IG"]` と `require_professional: true` が含まれていた。
- 途中で `business.facebook.com/business/loginpage/igoidc/callback/...` を経由する。ここに付く `code` は Meta 内部のものなので使わない。
- 最終的な redirect 先は `<REDIRECT_URI>?code=...&state=...#_=_` となる。`#_=_` は fragment なので、code には含まれない。
- redirect 先のページは存在しなくてよい。pictax は、アドレスバーの URL をユーザーに貼り付けてもらって code を取り出す。
- 登録したのは HTTPS の URL。`http://localhost` が通るかは **未確認**。

### 3.3 Code → access token（実機確認）

```
GET https://graph.facebook.com/v26.0/oauth/access_token
  ?client_id=<APP_ID>&client_secret=<APP_SECRET>&redirect_uri=<REDIRECT_URI>&code=<CODE>
→ { "access_token": "...", "token_type": "bearer" }
```

- `expires_in` は返らない。`debug_token` で確認した内容は次のとおり。
  - `type: SYSTEM_USER`、`expires_at: 0`（無期限）
  - scopes: `instagram_basic`、`instagram_content_publish`、`instagram_manage_comments`、`instagram_manage_messages`、`ads_management`、`ads_read`、`public_profile`
- 無期限なので、long-lived token への交換も refresh もしない。他の実装は `fb_exchange_token` で long-lived 化しているが [S16]、system user token には不要。
- この token を `graph.instagram.com` に送ると、`"Invalid OAuth access token - Cannot parse access token"`（code 190）になる。

### 3.4 投稿先アカウントの特定（実機確認）

この token は Instagram アカウントのものではなく、business system user のもの。

| 呼び出し                                                     | 結果                                                                    |
| ------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `GET /me?fields=id,name`                                     | `{}`                                                                    |
| `GET /me/accounts`                                           | `{"data":[]}`（Page がないため）                                        |
| `GET /me?fields=instagram_business_account`                  | code 100 "nonexisting field"                                            |
| `GET /me/businesses`                                         | code 100 "Missing Permission"                                           |
| **`GET /me/assigned_instagram_accounts?fields=id,username`** | **`{"data":[{"id":"1784…","username":"…"}]}`**                          |
| `GET /me?fields=client_business_id`                          | ビジネス ID が返る                                                      |
| `GET /<BUSINESS_ID>/owned_instagram_assets` など             | code 10 "Requires business_management permission"                       |
| `GET /<IG_ID>?fields=id,username`                            | 成功                                                                    |
| `GET /<IG_ID>/content_publishing_limit`                      | `{"quota_usage":0,"config":{"quota_total":100,"quota_duration":86400}}` |

- pictax は、`/me/assigned_instagram_accounts` が返した先頭のアカウントを投稿先にする。結果が空なら、ログイン時にアカウントを選び損ねたとみなしてエラーにする。

### 3.5 Dev mode / App Review

- アプリは未公開で App Review も受けていないが、Instagram テスターのアカウントでは 3.2〜3.4 がすべて通った。
- 単一画像の投稿は 2026-11-01 に pictax から成功した（`media` → status polling → `media_publish` → permalink 取得）。カルーセル（`is_carousel_item` と `media_type=CAROUSEL`）はまだ実機で試していない（**未確認**）。
- 統合ログインの token で IG id に GET すると code 100 / subcode 33 になった、という報告がある [S15]。こちらの v26.0 では再現しなかった。

## 4. 投稿フロー（すべて `https://graph.facebook.com/v26.0`、`access_token` 必須）

0. **IG user id を取得**: `GET /me/assigned_instagram_accounts?fields=id,username`（3.4）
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
  - 実機の `content_publishing_limit` は `quota_total: 100`、`quota_duration: 86400` だった（2026-11-01）。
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

- `location_id` は Facebook Page の ID（location data を持つもの）を指定する [S2]。
- **場所の検索はできない（実機確認）**。pictax の SYSTEM_USER token で `GET /v26.0/pages/search?q=...&fields=id,name,location` を呼ぶと、`{"message":"Authorization Error","code":100}` が返る。二次情報では、Pages Search は App Review で Page Public Metadata Access を得たアプリに限られる。Graph API Explorer は、Facebook ログインを持たないこのアプリではユーザー token を発行できない（`Invalid platform app`）。
- Instagram の場所ページ（`https://www.instagram.com/explore/locations/<id>/<slug>/`）の `<id>` は Instagram 独自の ID で、`location_id` に渡すと container 作成が `(#100) Param location_id is not a valid location page ID` で失敗する（実機確認、2026-12-03）。
- そのため pictax は、Facebook の場所ページのリンク（`https://www.facebook.com/pages/<名前>/<id>/`、`https://www.facebook.com/<名前>-<id>/`、`https://www.facebook.com/profile.php?id=<id>`）か ID そのものから `<id>` を取り出して `location_id` に使う。`facebook.com/<ユーザー名>` のような ID を含まない URL は受け付けない。ID が誤っていても、container 作成時のエラーとしてジョブが失敗し、`media_publish` には進まない。
- `user_tags` が子要素に付かなかった場合、`media_publish` の response に `config_issue=USER_TAGGING_FAILURE` が返る [S3]。

## 8. 実装メモ（Rust `InstagramPublisher`）

### Endpoint 一覧

| 用途           | Method        | URL                                                                                           |
| -------------- | ------------- | --------------------------------------------------------------------------------------------- |
| Authorize      | GET (browser) | `https://www.facebook.com/v26.0/dialog/oauth`                                                 |
| Code 交換      | GET           | `https://graph.facebook.com/v26.0/oauth/access_token`                                         |
| 投稿先 account | GET           | `https://graph.facebook.com/v26.0/me/assigned_instagram_accounts?fields=id,username`          |
| Container 作成 | POST          | `https://graph.facebook.com/v26.0/<IG_ID>/media`                                              |
| Status         | GET           | `https://graph.facebook.com/v26.0/<CONTAINER_ID>?fields=status_code,status`                   |
| Publish        | POST          | `https://graph.facebook.com/v26.0/<IG_ID>/media_publish`                                      |
| Quota          | GET           | `https://graph.facebook.com/v26.0/<IG_ID>/content_publishing_limit?fields=quota_usage,config` |
| Permalink      | GET           | `https://graph.facebook.com/v26.0/<MEDIA_ID>?fields=permalink`                                |

### 実装上の推奨

- **事前 validation**（API を呼ぶ前にアプリ側で確認する）:
  - 画像: JPEG、sRGB、8 MB 以下、幅 320〜1440 px、aspect ratio 4:5〜1.91:1
  - 件数: 2〜10 件
  - Caption: 2200 文字、hashtag 30、@ 20
  - 全画像の aspect ratio は揃えておくのが望ましい。1 枚目の比率で crop されるため [S1]。
- **画像 hosting**: upload API はなく、`image_url` に公開 URL を渡すしかない [S1]。pictax は R2 の公開バケットに置き、投稿後に削除する。
- **Token 管理**:
  - token と投稿先の IG id を OS keychain に保存する。system user token は無期限なので refresh しない。
  - `expires_in` が返った場合に限り、`expires_at` を記録し、期限が切れたら再接続を求める。
  - `client_secret` を使う処理は「server-side のみで行うこと」とされている [S7]。pictax は secret をアプリに埋め込まず、各自が自分の Meta アプリの secret を keychain に入れる。このためアプリ設定の「デスクトップアプリ」は「いいえ」にする（3.1）。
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
