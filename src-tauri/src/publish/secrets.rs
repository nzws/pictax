//! Secrets live in the macOS keychain under one service. They never reach SQLite, the
//! settings JSON, logs or IPC responses.

use std::sync::{Mutex, MutexGuard, PoisonError};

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

/// The long-lived Instagram User access token and the account it belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstagramToken {
    pub access_token: Secret,
    /// The professional account id used in Graph API paths (`<IG_ID>`).
    pub user_id: String,
    pub username: Option<String>,
    #[serde(with = "time::serde::rfc3339")]
    pub issued_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    pub expires_at: OffsetDateTime,
}

pub fn load_token(store: &dyn SecretStore) -> AppResult<Option<InstagramToken>> {
    store
        .get(Slot::InstagramToken)?
        .map(|stored| {
            serde_json::from_str(stored.expose()).map_err(|err| {
                AppError::Publish(format!(
                    "stored Instagram sign-in is unreadable ({err}); reconnect Instagram"
                ))
            })
        })
        .transpose()
}

/// Sign-in, logout and the background refresh all write the one keychain slot that holds
/// the sign-in. Every write goes through this lock, and the refresh compares before it
/// writes, so a slow refresh cannot undo a logout or replace a newer account.
static TOKEN_WRITES: Mutex<()> = Mutex::new(());

fn token_writes() -> MutexGuard<'static, ()> {
    TOKEN_WRITES.lock().unwrap_or_else(PoisonError::into_inner)
}

fn write_token(store: &dyn SecretStore, token: &InstagramToken) -> AppResult<()> {
    store.set(Slot::InstagramToken, &serde_json::to_string(token)?)
}

pub fn save_token(store: &dyn SecretStore, token: &InstagramToken) -> AppResult<()> {
    let _writing = token_writes();
    write_token(store, token)
}

pub fn delete_token(store: &dyn SecretStore) -> AppResult<()> {
    let _writing = token_writes();
    store.delete(Slot::InstagramToken)
}

/// Stores `fresh` only while `loaded` is still the stored sign-in. Returns `false`, storing
/// nothing, when the user logged out or connected again since `loaded` was read.
pub fn replace_token(
    store: &dyn SecretStore,
    loaded: &InstagramToken,
    fresh: &InstagramToken,
) -> AppResult<bool> {
    let _writing = token_writes();
    if load_token(store)?.as_ref() != Some(loaded) {
        return Ok(false);
    }
    write_token(store, fresh)?;
    Ok(true)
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
            access_token: Secret::new("IGQVJ-very-secret".into()),
            user_id: "1784".into(),
            username: Some("me".into()),
            issued_at: datetime!(2026-10-01 00:00 UTC),
            expires_at: datetime!(2026-11-30 00:00 UTC),
        };
        assert!(!format!("{token:?}").contains("very-secret"));
    }

    #[test]
    fn tokens_round_trip_through_the_store() {
        let store = MemoryStore::default();
        assert_eq!(load_token(&store).unwrap(), None);
        let token = InstagramToken {
            access_token: Secret::new("t".into()),
            user_id: "1784".into(),
            username: None,
            issued_at: datetime!(2026-10-01 00:00 UTC),
            expires_at: datetime!(2026-11-30 00:00 UTC),
        };
        save_token(&store, &token).unwrap();
        assert_eq!(load_token(&store).unwrap(), Some(token));
        delete_token(&store).unwrap();
        assert_eq!(load_token(&store).unwrap(), None);
    }
}
