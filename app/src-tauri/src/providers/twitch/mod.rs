//! Twitch provider.
//! - Auth: implicit grant against the user's own developer app (Helix).
//! - Live: Helix `streams/followed` (official).
//! - Playback: web GQL token -> usher HLS (unofficial, see playback.rs).
//!
//! Later phases add: chat (IRC/EventSub), watch-time + bonus claim + redemptions
//!   (web GQL with a Twitch web-client token).

pub mod auth;
pub mod chat;
pub mod playback;
pub mod points;
pub mod usercard;
pub mod webauth;

use std::collections::HashMap;
use std::sync::Arc;

use anyhow::{anyhow, Context};
use serde::{Deserialize, Serialize};
use tokio::sync::{Mutex, RwLock};

use self::points::TwitchPoints;
use super::{Account, LiveStream, Provider, ProviderId};
use crate::secrets;
use crate::settings::Settings;

const SECRET_KEY: &str = "twitch";
const HELIX: &str = "https://api.twitch.tv/helix";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TwitchAuth {
    pub access_token: String,
    pub client_id: String,
    pub account: Account,
    /// Unix seconds, if Twitch reported one.
    pub expires_at: Option<i64>,
}

pub struct Twitch {
    http: reqwest::Client,
    settings: Arc<RwLock<Settings>>,
    auth: RwLock<Option<TwitchAuth>>,
    avatars: Mutex<HashMap<String, String>>,
    /// User-initiated channel-point redemptions (own device-code session).
    pub points: TwitchPoints,
    pub web: webauth::TwitchWeb,
}

#[derive(Deserialize)]
struct Validate {
    login: String,
    user_id: String,
    expires_in: Option<i64>,
}

#[derive(Deserialize)]
struct Page<T> {
    data: Vec<T>,
    #[serde(default)]
    pagination: Pagination,
}

#[derive(Deserialize, Default)]
struct Pagination {
    cursor: Option<String>,
}

#[derive(Deserialize)]
struct HelixStream {
    user_id: String,
    user_login: String,
    user_name: String,
    game_name: String,
    title: String,
    viewer_count: u64,
    started_at: String,
    thumbnail_url: String,
}

#[derive(Deserialize)]
struct HelixUser {
    id: String,
    #[allow(dead_code)]
    login: String,
    display_name: String,
    profile_image_url: String,
}

impl Twitch {
    pub fn new(http: reqwest::Client, settings: Arc<RwLock<Settings>>) -> Self {
        let auth = secrets::load(SECRET_KEY).and_then(|s| serde_json::from_str::<TwitchAuth>(&s).ok());
        if let Some(a) = &auth {
            tracing::info!(login = %a.account.login, "restored Twitch session");
        }
        Self {
            points: TwitchPoints::new(http.clone()),
            web: webauth::TwitchWeb::new(http.clone()),
            http,
            settings,
            auth: RwLock::new(auth),
            avatars: Mutex::new(HashMap::new()),
        }
    }

    /// Full sign-in: browser OAuth -> validate -> fetch profile -> store in Credential Manager.
    pub async fn login(&self, open: impl FnOnce(&str) -> anyhow::Result<()>) -> anyhow::Result<Account> {
        let client_id = crate::app_ids::twitch_client_id(&self.settings.read().await.twitch_client_id);
        let grant = auth::implicit_grant(&client_id, open).await?;
        let v = self.validate(&grant.access_token).await?.ok_or_else(|| anyhow!("Twitch rejected the new token"))?;

        let me = self.users(&client_id, &grant.access_token, std::slice::from_ref(&v.user_id)).await?.into_iter().next();
        let account = Account {
            id: v.user_id.clone(),
            login: v.login.clone(),
            display_name: me.as_ref().map(|u| u.display_name.clone()).unwrap_or_else(|| v.login.clone()),
            avatar: me.map(|u| u.profile_image_url),
        };
        let expires_at = grant.expires_in.or(v.expires_in).filter(|s| *s > 0).map(|s| crate::poller::now_ms() / 1000 + s);
        let a = TwitchAuth { access_token: grant.access_token, client_id, account: account.clone(), expires_at };
        if let Err(e) = secrets::store(SECRET_KEY, &serde_json::to_string(&a)?) {
            tracing::warn!("could not save Twitch token to Credential Manager: {e:#}");
        }
        *self.auth.write().await = Some(a);
        tracing::info!(login = %account.login, "Twitch connected");
        Ok(account)
    }

    /// (login, access_token) for IRC chat, if signed in. The Phase-1 token
    /// carries chat:read/chat:edit, so it can both read and send.
    pub async fn chat_identity(&self) -> Option<(String, String)> {
        self.auth.read().await.as_ref().map(|a| (a.account.login.clone(), a.access_token.clone()))
    }

    pub async fn logout(&self) {
        if let Some(a) = self.auth.write().await.take() {
            // Best-effort token revocation.
            let _ = self
                .http
                .post("https://id.twitch.tv/oauth2/revoke")
                .form(&[("client_id", a.client_id.as_str()), ("token", a.access_token.as_str())])
                .send()
                .await;
        }
        secrets::delete(SECRET_KEY);
    }

    /// Ok(None) = token invalid/expired.
    async fn validate(&self, token: &str) -> anyhow::Result<Option<Validate>> {
        let r = self
            .http
            .get("https://id.twitch.tv/oauth2/validate")
            .header("Authorization", format!("OAuth {token}"))
            .send()
            .await?;
        if r.status() == reqwest::StatusCode::UNAUTHORIZED {
            return Ok(None);
        }
        Ok(Some(r.error_for_status()?.json().await?))
    }

    async fn helix_get<T: for<'de> Deserialize<'de>>(
        &self,
        client_id: &str,
        token: &str,
        path: &str,
        query: &[(&str, String)],
    ) -> anyhow::Result<Page<T>> {
        let r = self
            .http
            .get(format!("{HELIX}/{path}"))
            .header("Client-Id", client_id)
            .bearer_auth(token)
            .query(query)
            .send()
            .await
            .with_context(|| format!("Helix {path}"))?;
        if r.status() == reqwest::StatusCode::UNAUTHORIZED {
            return Err(anyhow!(Unauthorized));
        }
        Ok(r.error_for_status()?.json().await?)
    }

    async fn users(&self, client_id: &str, token: &str, ids: &[String]) -> anyhow::Result<Vec<HelixUser>> {
        let mut out = Vec::new();
        for chunk in ids.chunks(100) {
            let q: Vec<(&str, String)> = chunk.iter().map(|id| ("id", id.clone())).collect();
            out.extend(self.helix_get::<HelixUser>(client_id, token, "users", &q).await?.data);
        }
        Ok(out)
    }

    async fn drop_session(&self) {
        tracing::warn!("Twitch token rejected; signing out");
        *self.auth.write().await = None;
        secrets::delete(SECRET_KEY);
    }
}

#[derive(Debug)]
struct Unauthorized;
impl std::fmt::Display for Unauthorized {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Twitch session expired — reconnect in Settings")
    }
}
impl std::error::Error for Unauthorized {}

#[async_trait::async_trait]
impl Provider for Twitch {
    fn id(&self) -> ProviderId {
        ProviderId::Twitch
    }
    fn name(&self) -> &'static str {
        "Twitch"
    }

    async fn account(&self) -> Option<Account> {
        self.auth.read().await.as_ref().map(|a| a.account.clone())
    }

    async fn followed_live(&self) -> anyhow::Result<Vec<LiveStream>> {
        let Some(a) = self.auth.read().await.clone() else { return Ok(Vec::new()) };

        let mut streams: Vec<HelixStream> = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let mut q = vec![("user_id", a.account.id.clone()), ("first", "100".to_string())];
            if let Some(c) = &cursor {
                q.push(("after", c.clone()));
            }
            let page = match self.helix_get::<HelixStream>(&a.client_id, &a.access_token, "streams/followed", &q).await {
                Ok(p) => p,
                Err(e) if e.is::<Unauthorized>() => {
                    self.drop_session().await;
                    return Err(e);
                }
                Err(e) => return Err(e),
            };
            streams.extend(page.data);
            match page.pagination.cursor {
                Some(c) if !c.is_empty() && streams.len() < 1000 => cursor = Some(c),
                _ => break,
            }
        }

        // Avatars (cached for the session).
        let missing: Vec<String> = {
            let cache = self.avatars.lock().await;
            streams.iter().filter(|s| !cache.contains_key(&s.user_id)).map(|s| s.user_id.clone()).collect()
        };
        if !missing.is_empty() {
            match self.users(&a.client_id, &a.access_token, &missing).await {
                Ok(users) => {
                    let mut cache = self.avatars.lock().await;
                    for u in users {
                        cache.insert(u.id, u.profile_image_url);
                    }
                }
                Err(e) => tracing::debug!("avatar fetch failed: {e:#}"),
            }
        }
        let cache = self.avatars.lock().await;

        Ok(streams
            .into_iter()
            .map(|s| LiveStream {
                provider: ProviderId::Twitch,
                avatar: cache.get(&s.user_id).cloned(),
                channel_id: s.user_id,
                login: s.user_login,
                display_name: s.user_name,
                title: s.title,
                category: s.game_name,
                viewers: s.viewer_count,
                started_at: s.started_at,
                thumbnail: Some(s.thumbnail_url.replace("{width}", "440").replace("{height}", "248")),
            })
            .collect())
    }

    async fn resolve_playback(&self, channel: &str) -> anyhow::Result<String> {
        playback::master_url(&self.http, &self.web, &self.points, channel).await
    }
}
