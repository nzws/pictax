//! Secrets live in the macOS keychain under one service. They never reach SQLite, the
//! settings JSON, logs or IPC responses.

use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use ts_rs::TS;

use crate::error::{AppError, AppResult};

pub const SERVICE: &str = "dev.nzws.pictax";

/// Secrets the user enters in Settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum SecretKind {
    InstagramClientSecret,
    StagingSecretAccessKey,
}

/// Every keychain entry the app owns.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Slot {
    Entered(SecretKind),
    InstagramToken,
}

impl Slot {
    const fn account(self) -> &'static str {
        match self {
            Self::Entered(SecretKind::InstagramClientSecret) => "instagram-client-secret",
            Self::Entered(SecretKind::StagingSecretAccessKey) => "staging-secret-access-key",
            Self::InstagramToken => "instagram-token",
        }
    }
}

/// A secret value whose `Debug` output is redacted, so it cannot leak through logs or
/// error messages that format surrounding structs.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secret(String);

impl Secret {
    #[must_use]
    pub const fn new(value: String) -> Self {
        Self(value)
    }

    #[must_use]
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(<redacted>)")
    }
}

pub trait SecretStore: Send + Sync + std::fmt::Debug {
    fn get(&self, slot: Slot) -> AppResult<Option<Secret>>;
    fn set(&self, slot: Slot, value: &str) -> AppResult<()>;
    /// Succeeds when nothing is stored.
    fn delete(&self, slot: Slot) -> AppResult<()>;
}

#[derive(Debug, Default, Clone, Copy)]
pub struct Keychain;

fn keychain_error(err: &keyring::Error) -> AppError {
    AppError::Publish(format!("keychain: {err}"))
}

impl SecretStore for Keychain {
    fn get(&self, slot: Slot) -> AppResult<Option<Secret>> {
        let entry = keyring::Entry::new(SERVICE, slot.account()).map_err(|e| keychain_error(&e))?;
        match entry.get_password() {
            Ok(value) => Ok(Some(Secret::new(value))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(keychain_error(&err)),
        }
    }

    fn set(&self, slot: Slot, value: &str) -> AppResult<()> {
        keyring::Entry::new(SERVICE, slot.account())
            .and_then(|entry| entry.set_password(value))
            .map_err(|e| keychain_error(&e))
    }

    fn delete(&self, slot: Slot) -> AppResult<()> {
        let entry = keyring::Entry::new(SERVICE, slot.account()).map_err(|e| keychain_error(&e))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(keychain_error(&err)),
        }
    }
}

/// How a stored sign-in was made. Records from before Unified login carry no marker and
/// read as `InstagramLogin`; their tokens do not work on `graph.facebook.com`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SignIn {
    #[default]
    InstagramLogin,
    UnifiedLogin,
}

/// The access token Unified login issued and the Instagram account the sign-in shared.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstagramToken {
    #[serde(default)]
    pub sign_in: SignIn,
    pub access_token: Secret,
    /// The professional account id used in Graph API paths (`<IG_ID>`).
    pub user_id: String,
    pub username: Option<String>,
    /// `None` for a business system user token, which never expires.
    #[serde(default, with = "time::serde::rfc3339::option")]
    pub expires_at: Option<OffsetDateTime>,
}

impl InstagramToken {
    #[must_use]
    pub fn expired(&self, now: OffsetDateTime) -> bool {
        self.expires_at.is_some_and(|at| at <= now)
    }
}

/// The stored sign-in, or `None` when there is none or it predates Unified login and has to
/// be made again.
pub fn load_token(store: &dyn SecretStore) -> AppResult<Option<InstagramToken>> {
    let Some(stored) = store.get(Slot::InstagramToken)? else {
        return Ok(None);
    };
    let token: InstagramToken = serde_json::from_str(stored.expose()).map_err(|err| {
        AppError::Publish(format!(
            "stored Instagram sign-in is unreadable ({err}); reconnect Instagram"
        ))
    })?;
    Ok((token.sign_in == SignIn::UnifiedLogin).then_some(token))
}

pub fn save_token(store: &dyn SecretStore, token: &InstagramToken) -> AppResult<()> {
    store.set(Slot::InstagramToken, &serde_json::to_string(token)?)
}

pub fn delete_token(store: &dyn SecretStore) -> AppResult<()> {
    store.delete(Slot::InstagramToken)
}

#[cfg(test)]
pub mod memory {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use super::*;

    #[derive(Debug, Default)]
    pub struct MemoryStore(Mutex<HashMap<Slot, String>>);

    impl SecretStore for MemoryStore {
        fn get(&self, slot: Slot) -> AppResult<Option<Secret>> {
            Ok(self.0.lock().unwrap().get(&slot).cloned().map(Secret))
        }

        fn set(&self, slot: Slot, value: &str) -> AppResult<()> {
            self.0.lock().unwrap().insert(slot, value.to_owned());
            Ok(())
        }

        fn delete(&self, slot: Slot) -> AppResult<()> {
            self.0.lock().unwrap().remove(&slot);
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::memory::MemoryStore;
    use super::*;

    #[test]
    fn debug_output_never_shows_the_token() {
        let token = InstagramToken {
            sign_in: SignIn::UnifiedLogin,
            access_token: Secret::new("IGQVJ-very-secret".into()),
            user_id: "1784".into(),
            username: Some("me".into()),
            expires_at: Some(datetime!(2026-11-30 00:00 UTC)),
        };
        assert!(!format!("{token:?}").contains("very-secret"));
    }

    #[test]
    fn tokens_round_trip_through_the_store() {
        let store = MemoryStore::default();
        assert_eq!(load_token(&store).unwrap(), None);
        let token = InstagramToken {
            sign_in: SignIn::UnifiedLogin,
            access_token: Secret::new("t".into()),
            user_id: "1784".into(),
            username: None,
            expires_at: Some(datetime!(2026-11-30 00:00 UTC)),
        };
        save_token(&store, &token).unwrap();
        assert_eq!(load_token(&store).unwrap(), Some(token));
        delete_token(&store).unwrap();
        assert_eq!(load_token(&store).unwrap(), None);
    }

    #[test]
    fn a_token_stored_without_an_expiry_never_expires() {
        let store = MemoryStore::default();
        store
            .set(
                Slot::InstagramToken,
                r#"{"signIn":"unifiedLogin","accessToken":"t","userId":"1784","username":null}"#,
            )
            .unwrap();
        let token = load_token(&store).unwrap().unwrap();
        assert_eq!(token.expires_at, None);
        assert!(!token.expired(datetime!(2100-01-01 00:00 UTC)));
    }

    #[test]
    fn an_instagram_login_token_from_before_unified_login_is_not_a_sign_in() {
        let store = MemoryStore::default();
        store
            .set(
                Slot::InstagramToken,
                r#"{"accessToken":"IGAAT-old","userId":"1784","username":"me",
                    "issuedAt":"2026-10-20T00:00:00Z","expiresAt":"2100-01-01T00:00:00Z"}"#,
            )
            .unwrap();
        assert_eq!(load_token(&store).unwrap(), None);
    }
}
