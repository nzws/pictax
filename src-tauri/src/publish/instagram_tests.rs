use serde_json::json;
use time::macros::datetime;
use wiremock::matchers::{method, path, query_param};
use wiremock::{Mock, MockServer, Request, ResponseTemplate};

use super::*;
use crate::publish::secrets::memory::MemoryStore;
use crate::publish::secrets::{Slot, delete_token, save_token};

const TOKEN: &str = "IGAAT-secret-token";

fn token() -> InstagramToken {
    InstagramToken {
        access_token: Secret::new(TOKEN.into()),
        user_id: "1784".into(),
        username: Some("me".into()),
        issued_at: datetime!(2026-10-01 00:00 UTC),
        expires_at: datetime!(2026-11-30 00:00 UTC),
    }
}

fn endpoints(server: &MockServer) -> Endpoints {
    Endpoints {
        authorize: format!("{}/oauth/authorize", server.uri()),
        oauth: server.uri(),
        graph: server.uri(),
    }
}

fn publisher(server: &MockServer) -> InstagramPublisher {
    InstagramPublisher::new(http_client().unwrap(), &endpoints(server), &token())
}

fn form(request: &Request) -> HashMap<String, String> {
    let body = String::from_utf8(request.body.clone()).unwrap();
    Url::parse(&format!("http://form/?{body}"))
        .unwrap()
        .query_pairs()
        .into_owned()
        .collect()
}

async fn only_request(server: &MockServer) -> Request {
    let mut requests = server.received_requests().await.unwrap();
    assert_eq!(requests.len(), 1);
    requests.remove(0)
}

async fn answer(server: &MockServer, verb: &str, route: &str, response: ResponseTemplate) {
    Mock::given(method(verb))
        .and(path(route))
        .respond_with(response)
        .mount(server)
        .await;
}

#[tokio::test]
async fn carousel_items_carry_the_image_and_no_caption() {
    let server = MockServer::start().await;
    answer(
        &server,
        "POST",
        "/v26.0/1784/media",
        ResponseTemplate::new(200).set_body_json(json!({"id": "17890"})),
    )
    .await;

    let id = publisher(&server)
        .create_image_container("https://cdn.example.com/a.jpg", ImageRole::CarouselItem)
        .await
        .unwrap();

    assert_eq!(id, ContainerId("17890".into()));
    let sent = form(&only_request(&server).await);
    assert_eq!(sent["image_url"], "https://cdn.example.com/a.jpg");
    assert_eq!(sent["is_carousel_item"], "true");
    assert_eq!(sent["access_token"], TOKEN);
    assert!(!sent.contains_key("caption"));
}

#[tokio::test]
async fn a_single_photo_post_carries_its_caption() {
    let server = MockServer::start().await;
    answer(
        &server,
        "POST",
        "/v26.0/1784/media",
        ResponseTemplate::new(200).set_body_json(json!({"id": 17_891})),
    )
    .await;

    let id = publisher(&server)
        .create_image_container(
            "https://cdn.example.com/a.jpg",
            ImageRole::Post {
                caption: "Harbour #sea",
            },
        )
        .await
        .unwrap();

    assert_eq!(id, ContainerId("17891".into()));
    let sent = form(&only_request(&server).await);
    assert_eq!(sent["caption"], "Harbour #sea");
    assert!(!sent.contains_key("is_carousel_item"));
}

#[tokio::test]
async fn the_carousel_parent_lists_children_in_order() {
    let server = MockServer::start().await;
    answer(
        &server,
        "POST",
        "/v26.0/1784/media",
        ResponseTemplate::new(200).set_body_json(json!({"id": "p1"})),
    )
    .await;

    publisher(&server)
        .create_carousel_container(&[ContainerId("c2".into()), ContainerId("c1".into())], "hi")
        .await
        .unwrap();

    let sent = form(&only_request(&server).await);
    assert_eq!(sent["media_type"], "CAROUSEL");
    assert_eq!(sent["children"], "c2,c1");
    assert_eq!(sent["caption"], "hi");
}

#[tokio::test]
async fn reads_every_container_status() {
    let cases = [
        (
            json!({"status_code": "FINISHED"}),
            ContainerStatus::Finished,
        ),
        (
            json!({"status_code": "IN_PROGRESS"}),
            ContainerStatus::InProgress,
        ),
        (
            json!({"status_code": "PUBLISHED"}),
            ContainerStatus::Published,
        ),
        (json!({"status_code": "EXPIRED"}), ContainerStatus::Expired),
        (
            json!({"status_code": "ERROR", "status": "Error: 2207052"}),
            ContainerStatus::Error("Error: 2207052".into()),
        ),
    ];
    for (body, expected) in cases {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/v26.0/c1"))
            .and(query_param("fields", "status_code,status"))
            .and(query_param("access_token", TOKEN))
            .respond_with(ResponseTemplate::new(200).set_body_json(body))
            .mount(&server)
            .await;
        let status = publisher(&server)
            .container_status(&ContainerId("c1".into()))
            .await
            .unwrap();
        assert_eq!(status, expected);
    }
}

#[tokio::test]
async fn publish_sends_the_creation_id() {
    let server = MockServer::start().await;
    answer(
        &server,
        "POST",
        "/v26.0/1784/media_publish",
        ResponseTemplate::new(200).set_body_json(json!({"id": "1790"})),
    )
    .await;

    let media = publisher(&server)
        .publish(&ContainerId("p1".into()))
        .await
        .unwrap();

    assert_eq!(media, MediaId("1790".into()));
    assert_eq!(form(&only_request(&server).await)["creation_id"], "p1");
}

#[tokio::test]
async fn reads_quota_and_permalink() {
    let server = MockServer::start().await;
    answer(
        &server,
        "GET",
        "/v26.0/1784/content_publishing_limit",
        ResponseTemplate::new(200).set_body_json(json!({
            "data": [{"quota_usage": 3, "config": {"quota_total": 50, "quota_duration": 86400}}]
        })),
    )
    .await;
    answer(
        &server,
        "GET",
        "/v26.0/1790",
        ResponseTemplate::new(200)
            .set_body_json(json!({"id": "1790", "permalink": "https://www.instagram.com/p/x/"})),
    )
    .await;

    let publisher = publisher(&server);
    assert_eq!(
        publisher.publishing_quota().await.unwrap(),
        Some(Quota { used: 3, total: 50 })
    );
    assert_eq!(
        publisher
            .media_permalink(&MediaId("1790".into()))
            .await
            .unwrap()
            .as_deref(),
        Some("https://www.instagram.com/p/x/")
    );
}

async fn publish_error(response: ResponseTemplate) -> PublishError {
    let server = MockServer::start().await;
    answer(&server, "POST", "/v26.0/1784/media_publish", response).await;
    publisher(&server)
        .publish(&ContainerId("p1".into()))
        .await
        .unwrap_err()
}

fn graph_error(code: i64, subcode: Option<i64>) -> serde_json::Value {
    json!({"error": {
        "message": "Fatal",
        "type": "OAuthException",
        "code": code,
        "error_subcode": subcode,
        "error_user_msg": "Something specific",
        "fbtrace_id": "A1"
    }})
}

#[tokio::test]
async fn graph_errors_become_typed_and_known_not_to_have_published() {
    let cases = [
        (4, Some(2_207_051), ApiErrorKind::Blocked),
        (9007, Some(2_207_027), ApiErrorKind::ContainerNotReady),
        (9, Some(2_207_042), ApiErrorKind::PublishLimitReached),
        (190, None, ApiErrorKind::TokenInvalid),
        (9004, Some(2_207_052), ApiErrorKind::MediaFetchFailed),
    ];
    for (code, subcode, kind) in cases {
        let err =
            publish_error(ResponseTemplate::new(400).set_body_json(graph_error(code, subcode)))
                .await;
        let PublishError::Api(api) = &err else {
            panic!("expected an API error, got {err:?}");
        };
        assert_eq!((api.code, api.subcode, api.kind), (code, subcode, kind));
        assert_eq!(api.message, "Something specific");
        assert!(!err.may_have_taken_effect());
    }
}

#[tokio::test]
async fn server_failures_may_have_published() {
    let err = publish_error(ResponseTemplate::new(500).set_body_json(graph_error(2, None))).await;
    assert!(matches!(&err, PublishError::Api(api) if api.kind == ApiErrorKind::Transient));
    assert!(err.may_have_taken_effect());

    let err =
        publish_error(ResponseTemplate::new(502).set_body_string("<html>bad gateway</html>")).await;
    assert!(matches!(err, PublishError::NoAnswer(_)));

    let err = publish_error(ResponseTemplate::new(200).set_body_string("not json")).await;
    assert!(err.may_have_taken_effect());
}

#[tokio::test]
async fn a_timeout_is_an_unknown_outcome_and_never_leaks_the_token() {
    let server = MockServer::start().await;
    answer(
        &server,
        "POST",
        "/v26.0/1784/media_publish",
        ResponseTemplate::new(200)
            .set_body_json(json!({"id": "1"}))
            .set_delay(Duration::from_secs(5)),
    )
    .await;
    let http = Client::builder()
        .timeout(Duration::from_millis(200))
        .build()
        .unwrap();
    let publisher = InstagramPublisher::new(http, &endpoints(&server), &token());

    let err = publisher
        .publish(&ContainerId("p1".into()))
        .await
        .unwrap_err();

    assert!(matches!(err, PublishError::NoAnswer(_)), "{err:?}");
    assert!(err.may_have_taken_effect());
    assert!(!err.to_string().contains(TOKEN));
}

#[tokio::test]
async fn an_unreachable_host_is_known_not_to_have_published() {
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let endpoints = Endpoints {
        authorize: String::new(),
        oauth: String::new(),
        graph: format!("http://127.0.0.1:{port}"),
    };
    let publisher = InstagramPublisher::new(http_client().unwrap(), &endpoints, &token());

    let err = publisher
        .container_status(&ContainerId("c1".into()))
        .await
        .unwrap_err();

    assert!(matches!(err, PublishError::Unreachable(_)), "{err:?}");
    assert!(!err.to_string().contains(TOKEN));
}

fn settings() -> InstagramSettings {
    InstagramSettings {
        app_id: "990".into(),
        redirect_uri: "https://example.com/callback".into(),
    }
}

#[test]
fn the_authorize_url_asks_for_publishing_scopes() {
    let url = authorize_url(&settings(), &Endpoints::default(), "csrf1").unwrap();
    let url = Url::parse(&url).unwrap();
    let params: HashMap<String, String> = url.query_pairs().into_owned().collect();
    assert_eq!(url.host_str(), Some("www.instagram.com"));
    assert_eq!(params["client_id"], "990");
    assert_eq!(params["redirect_uri"], "https://example.com/callback");
    assert_eq!(params["response_type"], "code");
    assert_eq!(
        params["scope"],
        "instagram_business_basic,instagram_business_content_publish"
    );
    assert_eq!(params["state"], "csrf1");
    assert!(authorize_url(&InstagramSettings::default(), &Endpoints::default(), "s").is_err());
}

#[test]
fn the_redirect_yields_its_code_only_for_our_state() {
    let redirected = "https://example.com/callback?code=AQBx-1&state=csrf1#_";
    assert_eq!(
        code_from_redirect(redirected, Some("csrf1")).unwrap(),
        "AQBx-1"
    );
    assert!(code_from_redirect(redirected, Some("other")).is_err());
    assert!(code_from_redirect(redirected, None).is_err());
    assert!(code_from_redirect("AQBx-1", Some("csrf1")).is_err());
    let denied = "https://example.com/callback?error=access_denied&error_reason=user_denied\
                  &error_description=Permissions+error&state=csrf1";
    let err = code_from_redirect(denied, Some("csrf1")).unwrap_err();
    assert!(err.to_string().contains("Permissions error"));
}

async fn mount_token_exchange(server: &MockServer, short_lived: serde_json::Value) {
    answer(
        server,
        "POST",
        "/oauth/access_token",
        ResponseTemplate::new(200).set_body_json(short_lived),
    )
    .await;
    Mock::given(method("GET"))
        .and(path("/access_token"))
        .and(query_param("grant_type", "ig_exchange_token"))
        .and(query_param("client_secret", "app-secret"))
        .and(query_param("access_token", "short"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "access_token": "long", "token_type": "bearer", "expires_in": 5_184_000
        })))
        .mount(server)
        .await;
    Mock::given(method("GET"))
        .and(path("/v26.0/me"))
        .and(query_param("fields", "user_id,username"))
        .and(query_param("access_token", "long"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({"user_id": "1784", "username": "me", "id": "77"})),
        )
        .mount(server)
        .await;
}

#[tokio::test]
async fn exchanging_the_code_yields_a_sixty_day_token_for_the_account() {
    for short_lived in [
        json!({"access_token": "short", "user_id": 1784, "permissions": ["x"]}),
        json!({"data": [{"access_token": "short", "user_id": "1784", "permissions": "x"}]}),
    ] {
        let server = MockServer::start().await;
        mount_token_exchange(&server, short_lived).await;
        let now = datetime!(2026-10-20 00:00 UTC);

        let token = exchange_code(
            &http_client().unwrap(),
            &endpoints(&server),
            &settings(),
            &Secret::new("app-secret".into()),
            "AQBx-1",
            now,
        )
        .await
        .unwrap();

        assert_eq!(token.access_token.expose(), "long");
        assert_eq!(token.user_id, "1784");
        assert_eq!(token.username.as_deref(), Some("me"));
        assert_eq!(token.expires_at, datetime!(2026-12-19 00:00 UTC));
        let code_request = server
            .received_requests()
            .await
            .unwrap()
            .into_iter()
            .find(|r| r.url.path() == "/oauth/access_token")
            .unwrap();
        let sent = form(&code_request);
        assert_eq!(sent["client_id"], "990");
        assert_eq!(sent["client_secret"], "app-secret");
        assert_eq!(sent["grant_type"], "authorization_code");
        assert_eq!(sent["redirect_uri"], "https://example.com/callback");
        assert_eq!(sent["code"], "AQBx-1");
    }
}

#[tokio::test]
async fn a_rejected_code_reports_instagrams_reason() {
    let server = MockServer::start().await;
    answer(
        &server,
        "POST",
        "/oauth/access_token",
        ResponseTemplate::new(400).set_body_json(json!({
            "error_type": "OAuthException", "code": 400,
            "error_message": "This authorization code has been used"
        })),
    )
    .await;
    let err = exchange_code(
        &http_client().unwrap(),
        &endpoints(&server),
        &settings(),
        &Secret::new("app-secret".into()),
        "used",
        datetime!(2026-10-20 00:00 UTC),
    )
    .await
    .unwrap_err();
    assert!(err.to_string().contains("has been used"), "{err}");
}

#[tokio::test]
async fn refreshes_a_day_old_token_and_leaves_a_fresh_one_alone() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/refresh_access_token"))
        .and(query_param("grant_type", "ig_refresh_token"))
        .and(query_param("access_token", TOKEN))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "access_token": "renewed", "token_type": "bearer", "expires_in": 5_184_000
        })))
        .expect(1)
        .mount(&server)
        .await;
    let store = MemoryStore::default();
    save_token(&store, &token()).unwrap();
    let http = http_client().unwrap();

    let same_day = datetime!(2026-10-01 12:00 UTC);
    refresh_stored_token(&store, &http, &endpoints(&server), same_day)
        .await
        .unwrap();
    assert_eq!(load_token(&store).unwrap(), Some(token()));

    let next_week = datetime!(2026-10-08 00:00 UTC);
    refresh_stored_token(&store, &http, &endpoints(&server), next_week)
        .await
        .unwrap();
    let renewed = load_token(&store).unwrap().unwrap();
    assert_eq!(renewed.access_token.expose(), "renewed");
    assert_eq!(renewed.user_id, "1784");
    assert_eq!(renewed.issued_at, next_week);
    assert_eq!(renewed.expires_at, datetime!(2026-12-07 00:00 UTC));

    let expired = InstagramToken {
        expires_at: datetime!(2026-10-05 00:00 UTC),
        ..token()
    };
    assert!(!refresh_due(&expired, next_week));
    store.delete(Slot::InstagramToken).unwrap();
    refresh_stored_token(&store, &http, &endpoints(&server), next_week)
        .await
        .unwrap();
}

/// Runs a refresh whose answer arrives only after `meanwhile` changed the stored sign-in,
/// and returns what is stored afterwards.
async fn refresh_racing(meanwhile: impl FnOnce(&MemoryStore)) -> Option<InstagramToken> {
    let server = MockServer::start().await;
    answer(
        &server,
        "GET",
        "/refresh_access_token",
        ResponseTemplate::new(200)
            .set_delay(Duration::from_millis(200))
            .set_body_json(json!({
                "access_token": "renewed", "token_type": "bearer", "expires_in": 5_184_000
            })),
    )
    .await;
    let store = MemoryStore::default();
    save_token(&store, &token()).unwrap();
    let http = http_client().unwrap();
    let endpoints = endpoints(&server);
    let user = async {
        loop {
            let requests = server.received_requests().await.unwrap_or_default();
            if !requests.is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        meanwhile(&store);
    };
    let (refreshed, ()) = tokio::join!(
        refresh_stored_token(&store, &http, &endpoints, datetime!(2026-10-08 00:00 UTC)),
        user
    );
    refreshed.unwrap();
    load_token(&store).unwrap()
}

#[tokio::test]
async fn a_refresh_answered_after_logout_does_not_sign_back_in() {
    let stored = refresh_racing(|store| delete_token(store).unwrap()).await;
    assert_eq!(stored, None);
}

#[tokio::test]
async fn a_refresh_answered_after_reconnecting_keeps_the_new_account() {
    let other = InstagramToken {
        access_token: Secret::new("IGAAT-other-account".into()),
        user_id: "2001".into(),
        username: Some("other".into()),
        ..token()
    };
    let stored = refresh_racing(|store| save_token(store, &other).unwrap()).await;
    assert_eq!(stored, Some(other));
}

#[test]
fn status_reports_expiry() {
    let now = datetime!(2026-10-20 00:00 UTC);
    assert_eq!(
        InstagramStatus::of(Some(&token()), now),
        InstagramStatus {
            connected: true,
            username: Some("me".into()),
            expires_at: Some("2026-11-30T00:00:00Z".into()),
        }
    );
    assert!(!InstagramStatus::of(Some(&token()), datetime!(2026-12-01 00:00 UTC)).connected);
    assert!(!InstagramStatus::of(None, now).connected);
}
