//! Instagram API with Instagram Login, hand-written over reqwest because Meta ships no
//! Rust SDK for it. Endpoints, limits and error codes follow `docs/instagram-api.md`.
//! Access tokens and the app secret travel only in query strings or form bodies, and
//! every transport error is stripped of its URL before it can reach a log or the UI.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use reqwest::{Client, Response, Url};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize};
use time::OffsetDateTime;
use ts_rs::TS;

use super::publisher::{
    ApiError, ApiErrorKind, ContainerStatus, ImageRole, PublishError, PublishResult, Publisher,
    Quota,
};
use super::secrets::{InstagramToken, Secret, SecretStore, load_token, replace_token};
use super::{BoxFuture, ContainerId, MediaId};
use crate::error::{AppError, AppResult};
use crate::settings::InstagramSettings;

pub const API_VERSION: &str = "v26.0";
const SCOPES: &str = "instagram_business_basic,instagram_business_content_publish";

/// Hosts of the three Instagram Login surfaces. Tests point all of them at a local
/// server.
#[derive(Debug, Clone)]
pub struct Endpoints {
    pub authorize: String,
    pub oauth: String,
    pub graph: String,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            authorize: "https://www.instagram.com/oauth/authorize".into(),
            oauth: "https://api.instagram.com".into(),
            graph: "https://graph.instagram.com".into(),
        }
    }
}

pub fn http_client() -> AppResult<Client> {
    Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|err| AppError::Publish(format!("http client: {}", err.without_url())))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct InstagramStatus {
    /// A token is stored and has not expired.
    pub connected: bool,
    pub username: Option<String>,
    pub expires_at: Option<String>,
}

impl InstagramStatus {
    #[must_use]
    pub fn of(token: Option<&InstagramToken>, now: OffsetDateTime) -> Self {
        Self {
            connected: token.is_some_and(|t| t.expires_at > now),
            username: token.and_then(|t| t.username.clone()),
            expires_at: token.and_then(|t| {
                t.expires_at
                    .format(&time::format_description::well_known::Rfc3339)
                    .ok()
            }),
        }
    }
}

/// Graph ids arrive as strings or numbers depending on the endpoint.
fn id_string<'de, D: Deserializer<'de>>(deserializer: D) -> Result<String, D::Error> {
    match serde_json::Value::deserialize(deserializer)? {
        serde_json::Value::String(s) => Ok(s),
        serde_json::Value::Number(n) => Ok(n.to_string()),
        other => Err(serde::de::Error::custom(format!(
            "expected an id, got {other}"
        ))),
    }
}

#[derive(Deserialize)]
struct GraphErrorEnvelope {
    error: GraphError,
}

#[derive(Deserialize)]
struct GraphError {
    message: String,
    code: i64,
    error_subcode: Option<i64>,
    error_user_msg: Option<String>,
}

/// `api.instagram.com/oauth/access_token` reports errors in its own flat shape.
#[derive(Deserialize)]
struct OAuthError {
    code: i64,
    error_message: String,
}

fn parse_error(http_status: u16, body: &str) -> PublishError {
    let api = |code: i64, subcode: Option<i64>, message: String| {
        PublishError::Api(ApiError {
            http_status,
            code,
            subcode,
            message,
            kind: ApiErrorKind::classify(code, subcode),
        })
    };
    if let Ok(GraphErrorEnvelope { error }) = serde_json::from_str(body) {
        return api(
            error.code,
            error.error_subcode,
            error.error_user_msg.unwrap_or(error.message),
        );
    }
    if let Ok(error) = serde_json::from_str::<OAuthError>(body) {
        return api(error.code, None, error.error_message);
    }
    if http_status >= 500 {
        return PublishError::NoAnswer(format!("HTTP {http_status} without details"));
    }
    PublishError::Api(ApiError {
        http_status,
        code: 0,
        subcode: None,
        message: format!("HTTP {http_status} without details"),
        kind: ApiErrorKind::Other,
    })
}

fn transport_error(err: reqwest::Error) -> PublishError {
    let err = err.without_url();
    if err.is_connect() || err.is_builder() {
        PublishError::Unreachable(err.to_string())
    } else {
        PublishError::NoAnswer(err.to_string())
    }
}

async fn read<T: DeserializeOwned>(response: Response) -> PublishResult<T> {
    let status = response.status().as_u16();
    let body = response.text().await.map_err(transport_error)?;
    if (200..300).contains(&status) {
        serde_json::from_str(&body)
            .map_err(|err| PublishError::NoAnswer(format!("unreadable answer: {err}")))
    } else {
        Err(parse_error(status, &body))
    }
}

fn to_app(err: &PublishError) -> AppError {
    AppError::Publish(err.to_string())
}

#[derive(Deserialize)]
struct Created {
    #[serde(deserialize_with = "id_string")]
    id: String,
}

#[derive(Deserialize)]
struct StatusBody {
    status_code: String,
    status: Option<String>,
}

#[derive(Deserialize)]
struct PermalinkBody {
    permalink: Option<String>,
}

#[derive(Deserialize)]
struct QuotaBody {
    data: Vec<QuotaEntry>,
}

#[derive(Deserialize)]
struct QuotaEntry {
    quota_usage: u32,
    config: QuotaConfig,
}

#[derive(Deserialize)]
struct QuotaConfig {
    quota_total: u32,
}

/// Publishes to the account a stored long-lived token belongs to.
#[derive(Debug, Clone)]
pub struct InstagramPublisher {
    http: Client,
    graph: String,
    user_id: String,
    token: Secret,
}

impl InstagramPublisher {
    #[must_use]
    pub fn new(http: Client, endpoints: &Endpoints, token: &InstagramToken) -> Self {
        Self {
            http,
            graph: endpoints.graph.trim_end_matches('/').to_owned(),
            user_id: token.user_id.clone(),
            token: token.access_token.clone(),
        }
    }

    fn url(&self, path: &str) -> String {
        format!("{}/{API_VERSION}/{path}", self.graph)
    }

    async fn get<T: DeserializeOwned>(&self, path: &str, fields: &str) -> PublishResult<T> {
        let response = self
            .http
            .get(self.url(path))
            .query(&[("fields", fields), ("access_token", self.token.expose())])
            .send()
            .await
            .map_err(transport_error)?;
        read(response).await
    }

    async fn post<T: DeserializeOwned>(
        &self,
        path: &str,
        form: &[(&str, &str)],
    ) -> PublishResult<T> {
        let mut form = form.to_vec();
        form.push(("access_token", self.token.expose()));
        let response = self
            .http
            .post(self.url(path))
            .form(&form)
            .send()
            .await
            .map_err(transport_error)?;
        read(response).await
    }
}

impl Publisher for InstagramPublisher {
    fn create_image_container<'a>(
        &'a self,
        image_url: &'a str,
        role: ImageRole<'a>,
    ) -> BoxFuture<'a, PublishResult<ContainerId>> {
        Box::pin(async move {
            let mut form = vec![("image_url", image_url)];
            match role {
                ImageRole::CarouselItem => form.push(("is_carousel_item", "true")),
                ImageRole::Post { caption } if !caption.is_empty() => {
                    form.push(("caption", caption));
                }
                ImageRole::Post { .. } => {}
            }
            let created: Created = self.post(&format!("{}/media", self.user_id), &form).await?;
            Ok(ContainerId(created.id))
        })
    }

    fn create_carousel_container<'a>(
        &'a self,
        children: &'a [ContainerId],
        caption: &'a str,
    ) -> BoxFuture<'a, PublishResult<ContainerId>> {
        Box::pin(async move {
            let children = children
                .iter()
                .map(|c| c.0.as_str())
                .collect::<Vec<_>>()
                .join(",");
            let mut form = vec![("media_type", "CAROUSEL"), ("children", children.as_str())];
            if !caption.is_empty() {
                form.push(("caption", caption));
            }
            let created: Created = self.post(&format!("{}/media", self.user_id), &form).await?;
            Ok(ContainerId(created.id))
        })
    }

    fn container_status<'a>(
        &'a self,
        container: &'a ContainerId,
    ) -> BoxFuture<'a, PublishResult<ContainerStatus>> {
        Box::pin(async move {
            let body: StatusBody = self.get(&container.0, "status_code,status").await?;
            Ok(match body.status_code.as_str() {
                "FINISHED" => ContainerStatus::Finished,
                "IN_PROGRESS" => ContainerStatus::InProgress,
                "PUBLISHED" => ContainerStatus::Published,
                "EXPIRED" => ContainerStatus::Expired,
                "ERROR" => ContainerStatus::Error(body.status.unwrap_or_else(|| "ERROR".into())),
                other => ContainerStatus::Error(format!("unexpected status {other}")),
            })
        })
    }

    fn publish<'a>(&'a self, container: &'a ContainerId) -> BoxFuture<'a, PublishResult<MediaId>> {
        Box::pin(async move {
            let created: Created = self
                .post(
                    &format!("{}/media_publish", self.user_id),
                    &[("creation_id", container.0.as_str())],
                )
                .await?;
            Ok(MediaId(created.id))
        })
    }

    fn media_permalink<'a>(
        &'a self,
        media: &'a MediaId,
    ) -> BoxFuture<'a, PublishResult<Option<String>>> {
        Box::pin(async move {
            let body: PermalinkBody = self.get(&media.0, "permalink").await?;
            Ok(body.permalink)
        })
    }

    fn publishing_quota(&self) -> BoxFuture<'_, PublishResult<Option<Quota>>> {
        Box::pin(async move {
            let body: QuotaBody = self
                .get(
                    &format!("{}/content_publishing_limit", self.user_id),
                    "quota_usage,config",
                )
                .await?;
            Ok(body.data.first().map(|entry| Quota {
                used: entry.quota_usage,
                total: entry.config.quota_total,
            }))
        })
    }
}

/// The browser URL that starts Business Login for Instagram.
pub fn authorize_url(
    settings: &InstagramSettings,
    endpoints: &Endpoints,
    state: &str,
) -> AppResult<String> {
    let app_id = settings.app_id.trim();
    let redirect_uri = settings.redirect_uri.trim();
    if app_id.is_empty() || redirect_uri.is_empty() {
        return Err(AppError::Invalid(
            "set the Instagram app id and redirect URI in Settings first".into(),
        ));
    }
    let mut url = Url::parse(&endpoints.authorize)
        .map_err(|err| AppError::Invalid(format!("authorize URL: {err}")))?;
    url.query_pairs_mut()
        .append_pair("client_id", app_id)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", SCOPES)
        .append_pair("state", state);
    Ok(url.into())
}

/// The authorization code from the address Instagram redirected the browser to.
pub fn code_from_redirect(redirected: &str, expected_state: Option<&str>) -> AppResult<String> {
    let url = Url::parse(redirected.trim()).map_err(|_| {
        AppError::Invalid("paste the full address the browser was redirected to".into())
    })?;
    let params: HashMap<String, String> = url.query_pairs().into_owned().collect();
    if let Some(error) = params.get("error") {
        let reason = params.get("error_description").unwrap_or(error);
        return Err(AppError::Invalid(format!(
            "Instagram sign-in failed: {reason}"
        )));
    }
    match expected_state {
        None => {
            return Err(AppError::Invalid(
                "start the Instagram sign-in from pictax, then paste the address".into(),
            ));
        }
        Some(expected) if params.get("state").map(String::as_str) != Some(expected) => {
            return Err(AppError::Invalid(
                "this address belongs to an older sign-in attempt; start again".into(),
            ));
        }
        Some(_) => {}
    }
    params
        .get("code")
        .map(|code| code.trim_end_matches("#_").to_owned())
        .filter(|code| !code.is_empty())
        .ok_or_else(|| AppError::Invalid("the address has no authorization code".into()))
}

#[derive(Deserialize)]
#[serde(untagged)]
enum ShortLivedBody {
    Flat(ShortLived),
    Wrapped { data: Vec<ShortLived> },
}

#[derive(Deserialize)]
struct ShortLived {
    access_token: Secret,
}

#[derive(Deserialize)]
struct LongLived {
    access_token: Secret,
    expires_in: i64,
}

#[derive(Deserialize)]
struct Me {
    #[serde(deserialize_with = "id_string")]
    user_id: String,
    username: Option<String>,
}

fn lifetime(now: OffsetDateTime, expires_in: i64) -> OffsetDateTime {
    now + time::Duration::seconds(expires_in)
}

/// Code → short-lived token → long-lived token, then the account it belongs to.
pub async fn exchange_code(
    http: &Client,
    endpoints: &Endpoints,
    settings: &InstagramSettings,
    client_secret: &Secret,
    code: &str,
    now: OffsetDateTime,
) -> AppResult<InstagramToken> {
    let response = http
        .post(format!("{}/oauth/access_token", endpoints.oauth))
        .form(&[
            ("client_id", settings.app_id.trim()),
            ("client_secret", client_secret.expose()),
            ("grant_type", "authorization_code"),
            ("redirect_uri", settings.redirect_uri.trim()),
            ("code", code),
        ])
        .send()
        .await
        .map_err(|err| to_app(&transport_error(err)))?;
    let short = match read::<ShortLivedBody>(response)
        .await
        .map_err(|err| to_app(&err))?
    {
        ShortLivedBody::Flat(short) => short,
        ShortLivedBody::Wrapped { data } => data
            .into_iter()
            .next()
            .ok_or_else(|| AppError::Publish("Instagram returned no token".into()))?,
    };
    let response = http
        .get(format!("{}/access_token", endpoints.graph))
        .query(&[
            ("grant_type", "ig_exchange_token"),
            ("client_secret", client_secret.expose()),
            ("access_token", short.access_token.expose()),
        ])
        .send()
        .await
        .map_err(|err| to_app(&transport_error(err)))?;
    let long: LongLived = read(response).await.map_err(|err| to_app(&err))?;
    let response = http
        .get(format!("{}/{API_VERSION}/me", endpoints.graph))
        .query(&[
            ("fields", "user_id,username"),
            ("access_token", long.access_token.expose()),
        ])
        .send()
        .await
        .map_err(|err| to_app(&transport_error(err)))?;
    let me: Me = read(response).await.map_err(|err| to_app(&err))?;
    Ok(InstagramToken {
        access_token: long.access_token,
        user_id: me.user_id,
        username: me.username,
        issued_at: now,
        expires_at: lifetime(now, long.expires_in),
    })
}

/// Meta refreshes only tokens at least a day old that have not expired. Refreshing on
/// the first chance each day keeps the 60-day window as wide as possible.
#[must_use]
pub fn refresh_due(token: &InstagramToken, now: OffsetDateTime) -> bool {
    now - token.issued_at >= time::Duration::days(1) && now < token.expires_at
}

pub async fn refresh(
    http: &Client,
    endpoints: &Endpoints,
    token: &InstagramToken,
    now: OffsetDateTime,
) -> AppResult<InstagramToken> {
    let response = http
        .get(format!("{}/refresh_access_token", endpoints.graph))
        .query(&[
            ("grant_type", "ig_refresh_token"),
            ("access_token", token.access_token.expose()),
        ])
        .send()
        .await
        .map_err(|err| to_app(&transport_error(err)))?;
    let fresh: LongLived = read(response).await.map_err(|err| to_app(&err))?;
    Ok(InstagramToken {
        access_token: fresh.access_token,
        issued_at: now,
        expires_at: lifetime(now, fresh.expires_in),
        ..token.clone()
    })
}

/// One maintenance pass: refreshes the stored token when Meta allows it. The answer is
/// dropped if the user logged out or connected another account while it was in flight.
pub async fn refresh_stored_token(
    store: &dyn SecretStore,
    http: &Client,
    endpoints: &Endpoints,
    now: OffsetDateTime,
) -> AppResult<()> {
    let Some(token) = load_token(store)? else {
        return Ok(());
    };
    if refresh_due(&token, now) {
        let fresh = refresh(http, endpoints, &token, now).await?;
        if replace_token(store, &token, &fresh)? {
            tracing::info!(expires_at = %fresh.expires_at, "refreshed the Instagram token");
        } else {
            tracing::info!("the Instagram sign-in changed during a refresh; keeping the change");
        }
    }
    Ok(())
}

/// Checks the stored token at startup and then hourly.
pub async fn keep_token_fresh(store: Arc<dyn SecretStore>) {
    let http = match http_client() {
        Ok(http) => http,
        Err(err) => {
            tracing::warn!(%err, "token refresh disabled");
            return;
        }
    };
    let endpoints = Endpoints::default();
    loop {
        let now = OffsetDateTime::now_utc();
        if let Err(err) = refresh_stored_token(store.as_ref(), &http, &endpoints, now).await {
            tracing::warn!(%err, "could not refresh the Instagram token");
        }
        tokio::time::sleep(Duration::from_secs(60 * 60)).await;
    }
}

#[cfg(test)]
#[path = "instagram_tests.rs"]
mod tests;
