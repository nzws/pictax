//! Instagram API through Unified login (Facebook Login for Business with a login
//! configuration), hand-written over reqwest because Meta ships no Rust SDK for it. Endpoints, limits and error codes follow `docs/instagram-api.md`.
//! Access tokens and the app secret travel only in query strings or form bodies, and
//! every transport error is stripped of its URL before it can reach a log or the UI.

use std::collections::HashMap;
use std::time::Duration;

use reqwest::{Client, Response, Url};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize};
use time::OffsetDateTime;
use ts_rs::TS;

use super::publisher::{
    ApiError, ApiErrorKind, ContainerStatus, ImageRole, PostFields, PublishError, PublishResult,
    Publisher, Quota,
};
use super::secrets::{InstagramToken, Secret, SignIn};
use super::{BoxFuture, ContainerId, MediaId};
use crate::error::{AppError, AppResult};
use crate::settings::InstagramSettings;

pub const API_VERSION: &str = "v26.0";

/// The login dialog and the Graph API host. Tests point both at a local server.
#[derive(Debug, Clone)]
pub struct Endpoints {
    pub authorize: String,
    pub graph: String,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            authorize: format!("https://www.facebook.com/{API_VERSION}/dialog/oauth"),
            graph: "https://graph.facebook.com".into(),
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
    /// `None` for a token that never expires.
    pub expires_at: Option<String>,
}

impl InstagramStatus {
    #[must_use]
    pub fn of(token: Option<&InstagramToken>, now: OffsetDateTime) -> Self {
        Self {
            connected: token.is_some_and(|t| !t.expired(now)),
            username: token.and_then(|t| t.username.clone()),
            expires_at: token.and_then(|t| {
                t.expires_at?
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

/// Publishes to the Instagram account a stored sign-in was shared.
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

fn push_post_fields<'a>(form: &mut Vec<(&'static str, &'a str)>, post: PostFields<'a>) {
    if !post.caption.is_empty() {
        form.push(("caption", post.caption));
    }
    if let Some(location) = post.location {
        form.push(("location_id", location.as_str()));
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
                ImageRole::Post(post) => push_post_fields(&mut form, post),
            }
            let created: Created = self.post(&format!("{}/media", self.user_id), &form).await?;
            Ok(ContainerId(created.id))
        })
    }

    fn create_carousel_container<'a>(
        &'a self,
        children: &'a [ContainerId],
        post: PostFields<'a>,
    ) -> BoxFuture<'a, PublishResult<ContainerId>> {
        Box::pin(async move {
            let children = children
                .iter()
                .map(|c| c.0.as_str())
                .collect::<Vec<_>>()
                .join(",");
            let mut form = vec![("media_type", "CAROUSEL"), ("children", children.as_str())];
            push_post_fields(&mut form, post);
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

/// The browser URL that starts Unified login. The login configuration (`config_id`) sets the
/// permissions and the token type, so no `scope` is sent.
pub fn authorize_url(
    settings: &InstagramSettings,
    endpoints: &Endpoints,
    state: &str,
) -> AppResult<String> {
    let app_id = settings.app_id.trim();
    let config_id = settings.config_id.trim();
    let redirect_uri = settings.redirect_uri.trim();
    if app_id.is_empty() || config_id.is_empty() || redirect_uri.is_empty() {
        return Err(AppError::Invalid(
            "set the app id, configuration id and redirect URI in Settings first".into(),
        ));
    }
    let mut url = Url::parse(&endpoints.authorize)
        .map_err(|err| AppError::Invalid(format!("authorize URL: {err}")))?;
    url.query_pairs_mut()
        .append_pair("client_id", app_id)
        .append_pair("config_id", config_id)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("override_default_response_type", "true")
        .append_pair("state", state);
    Ok(url.into())
}

/// The authorization code from the address Meta redirected the browser to.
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
        .filter(|code| !code.is_empty())
        .cloned()
        .ok_or_else(|| AppError::Invalid("the address has no authorization code".into()))
}

#[derive(Deserialize)]
struct AccessToken {
    access_token: Secret,
    /// Absent for business system user tokens, which never expire.
    expires_in: Option<i64>,
}

#[derive(Deserialize)]
struct AssignedAccounts {
    data: Vec<AssignedAccount>,
}

#[derive(Deserialize)]
struct AssignedAccount {
    #[serde(deserialize_with = "id_string")]
    id: String,
    username: Option<String>,
}

/// Code → access token, then the Instagram account the sign-in shared. The token belongs to
/// a business system user, not to the Instagram account, so `/me` does not name the account;
/// `/me/assigned_instagram_accounts` does.
pub async fn exchange_code(
    http: &Client,
    endpoints: &Endpoints,
    settings: &InstagramSettings,
    client_secret: &Secret,
    code: &str,
    now: OffsetDateTime,
) -> AppResult<InstagramToken> {
    let response = http
        .get(format!(
            "{}/{API_VERSION}/oauth/access_token",
            endpoints.graph
        ))
        .query(&[
            ("client_id", settings.app_id.trim()),
            ("client_secret", client_secret.expose()),
            ("redirect_uri", settings.redirect_uri.trim()),
            ("code", code),
        ])
        .send()
        .await
        .map_err(|err| to_app(&transport_error(err)))?;
    let token: AccessToken = read(response).await.map_err(|err| to_app(&err))?;
    let response = http
        .get(format!(
            "{}/{API_VERSION}/me/assigned_instagram_accounts",
            endpoints.graph
        ))
        .query(&[
            ("fields", "id,username"),
            ("access_token", token.access_token.expose()),
        ])
        .send()
        .await
        .map_err(|err| to_app(&transport_error(err)))?;
    let accounts: AssignedAccounts = read(response).await.map_err(|err| to_app(&err))?;
    let account = accounts.data.into_iter().next().ok_or_else(|| {
        AppError::Invalid(
            "the sign-in shared no Instagram professional account; connect again and select one"
                .into(),
        )
    })?;
    Ok(InstagramToken {
        sign_in: SignIn::UnifiedLogin,
        access_token: token.access_token,
        user_id: account.id,
        username: account.username,
        expires_at: token
            .expires_in
            .filter(|seconds| *seconds > 0)
            .map(|seconds| now + time::Duration::seconds(seconds)),
    })
}

#[cfg(test)]
#[path = "instagram_tests.rs"]
mod tests;
