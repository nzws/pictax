use serde_json::json;
use time::macros::datetime;
use wiremock::matchers::{method, path, query_param};
use wiremock::{Mock, MockServer, Request, ResponseTemplate};

use super::*;
use crate::ids::LocationId;

const TOKEN: &str = "IGAAT-secret-token";

fn token() -> InstagramToken {
    InstagramToken {
        sign_in: SignIn::UnifiedLogin,
        access_token: Secret::new(TOKEN.into()),
        user_id: "1784".into(),
        username: Some("me".into()),
        expires_at: None,
    }
}

fn endpoints(server: &MockServer) -> Endpoints {
    Endpoints {
        authorize: format!("{}/dialog/oauth", server.uri()),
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
            ImageRole::Post(PostFields {
                caption: "Harbour #sea",
                location: None,
            }),
        )
        .await
        .unwrap();

    assert_eq!(id, ContainerId("17891".into()));
    let sent = form(&only_request(&server).await);
    assert_eq!(sent["caption"], "Harbour #sea");
    assert!(!sent.contains_key("is_carousel_item"));
    assert!(!sent.contains_key("location_id"));
}

#[tokio::test]
async fn a_single_photo_post_carries_its_location() {
    let server = MockServer::start().await;
    answer(
        &server,
        "POST",
        "/v26.0/1784/media",
        ResponseTemplate::new(200).set_body_json(json!({"id": "p1"})),
    )
    .await;
    let location = LocationId::try_from("213385402".to_owned()).unwrap();

    publisher(&server)
        .create_image_container(
            "https://cdn.example.com/a.jpg",
            ImageRole::Post(PostFields {
                caption: "",
                location: Some(&location),
            }),
        )
        .await
        .unwrap();

    let sent = form(&only_request(&server).await);
    assert_eq!(sent["location_id"], "213385402");
    assert!(!sent.contains_key("caption"));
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
        .create_carousel_container(
            &[ContainerId("c2".into()), ContainerId("c1".into())],
            PostFields {
                caption: "hi",
                location: Some(&LocationId::try_from("42".to_owned()).unwrap()),
            },
        )
        .await
        .unwrap();

    let sent = form(&only_request(&server).await);
    assert_eq!(sent["media_type"], "CAROUSEL");
    assert_eq!(sent["children"], "c2,c1");
    assert_eq!(sent["caption"], "hi");
    assert_eq!(sent["location_id"], "42");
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
        config_id: "1087".into(),
        redirect_uri: "https://example.com/callback".into(),
    }
}

#[test]
fn the_authorize_url_names_the_login_configuration() {
    let url = authorize_url(&settings(), &Endpoints::default(), "csrf1").unwrap();
    let url = Url::parse(&url).unwrap();
    let params: HashMap<String, String> = url.query_pairs().into_owned().collect();
    assert_eq!(url.host_str(), Some("www.facebook.com"));
    assert_eq!(url.path(), "/v26.0/dialog/oauth");
    assert_eq!(params["client_id"], "990");
    assert_eq!(params["config_id"], "1087");
    assert_eq!(params["redirect_uri"], "https://example.com/callback");
    assert_eq!(params["response_type"], "code");
    assert_eq!(params["override_default_response_type"], "true");
    assert_eq!(params["state"], "csrf1");
    assert!(!params.contains_key("scope"));
    let no_config = InstagramSettings {
        config_id: " ".into(),
        ..settings()
    };
    assert!(authorize_url(&no_config, &Endpoints::default(), "s").is_err());
    assert!(authorize_url(&InstagramSettings::default(), &Endpoints::default(), "s").is_err());
}

#[test]
fn the_redirect_yields_its_code_only_for_our_state() {
    let redirected = "https://example.com/callback?code=AQBx-1&state=csrf1#_=_";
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

async fn mount_code_exchange(server: &MockServer, token: serde_json::Value) {
    Mock::given(method("GET"))
        .and(path("/v26.0/oauth/access_token"))
        .and(query_param("client_id", "990"))
        .and(query_param("client_secret", "app-secret"))
        .and(query_param("redirect_uri", "https://example.com/callback"))
        .and(query_param("code", "AQBx-1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(token))
        .mount(server)
        .await;
}

async fn mount_assigned_accounts(server: &MockServer, accounts: serde_json::Value) {
    Mock::given(method("GET"))
        .and(path("/v26.0/me/assigned_instagram_accounts"))
        .and(query_param("fields", "id,username"))
        .and(query_param("access_token", "system-user"))
        .respond_with(ResponseTemplate::new(200).set_body_json(accounts))
        .mount(server)
        .await;
}

async fn exchange(server: &MockServer) -> AppResult<InstagramToken> {
    exchange_code(
        &http_client().unwrap(),
        &endpoints(server),
        &settings(),
        &Secret::new("app-secret".into()),
        "AQBx-1",
        datetime!(2026-11-01 00:00 UTC),
    )
    .await
}

#[tokio::test]
async fn exchanging_the_code_yields_a_lasting_token_for_the_shared_account() {
    let server = MockServer::start().await;
    mount_code_exchange(
        &server,
        json!({"access_token": "system-user", "token_type": "bearer"}),
    )
    .await;
    mount_assigned_accounts(
        &server,
        json!({"data": [{"id": "17841452160917914", "username": "me"}], "paging": {}}),
    )
    .await;

    let token = exchange(&server).await.unwrap();

    assert_eq!(token.access_token.expose(), "system-user");
    assert_eq!(token.user_id, "17841452160917914");
    assert_eq!(token.username.as_deref(), Some("me"));
    assert_eq!(token.expires_at, None);
}

#[tokio::test]
async fn a_token_with_a_lifetime_records_when_it_expires() {
    let server = MockServer::start().await;
    mount_code_exchange(
        &server,
        json!({"access_token": "system-user", "token_type": "bearer", "expires_in": 3600}),
    )
    .await;
    mount_assigned_accounts(&server, json!({"data": [{"id": 1784}]})).await;

    let token = exchange(&server).await.unwrap();

    assert_eq!(token.user_id, "1784");
    assert_eq!(token.expires_at, Some(datetime!(2026-11-01 01:00 UTC)));
}

#[tokio::test]
async fn a_sign_in_that_shared_no_account_is_rejected() {
    let server = MockServer::start().await;
    mount_code_exchange(&server, json!({"access_token": "system-user"})).await;
    mount_assigned_accounts(&server, json!({"data": []})).await;

    let err = exchange(&server).await.unwrap_err();

    assert!(
        err.to_string()
            .contains("no Instagram professional account"),
        "{err}"
    );
}

#[tokio::test]
async fn a_rejected_code_reports_metas_reason() {
    let server = MockServer::start().await;
    answer(
        &server,
        "GET",
        "/v26.0/oauth/access_token",
        ResponseTemplate::new(400).set_body_json(json!({"error": {
            "message": "This authorization code has been used.",
            "type": "OAuthException", "code": 100, "fbtrace_id": "A1"
        }})),
    )
    .await;

    let err = exchange(&server).await.unwrap_err();

    assert!(err.to_string().contains("has been used"), "{err}");
    assert!(!err.to_string().contains("app-secret"), "{err}");
}

#[test]
fn status_reports_expiry() {
    let now = datetime!(2026-10-20 00:00 UTC);
    assert_eq!(
        InstagramStatus::of(Some(&token()), now),
        InstagramStatus {
            connected: true,
            username: Some("me".into()),
            expires_at: None,
        }
    );
    let expiring = InstagramToken {
        expires_at: Some(datetime!(2026-11-30 00:00 UTC)),
        ..token()
    };
    assert_eq!(
        InstagramStatus::of(Some(&expiring), now)
            .expires_at
            .as_deref(),
        Some("2026-11-30T00:00:00Z")
    );
    assert!(!InstagramStatus::of(Some(&expiring), datetime!(2026-12-01 00:00 UTC)).connected);
    assert!(!InstagramStatus::of(None, now).connected);
}
