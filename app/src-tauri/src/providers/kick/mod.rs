//! Kick provider — UNOFFICIAL v2 API (ToS grey, accepted risk). Followed lists
//! need a Kick login we don't have, so per the plan this uses a **manual slug
//! list** (Settings → Kick). Live status + playback come from the channel API;
//! chat is read-only over Pusher (`kick/chat.rs`). Sending needs Kick OAuth,
//! which is not wired yet.
//!
//! NOTE: kick.com sits behind Cloudflare and may reject non-browser requests;
//! if live detection 403s, that is the cause (flagged for follow-up).

pub mod chat;

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, Context};
use serde::Deserialize;
use tokio::sync::{Mutex, RwLock};

use super::{Account, LiveStream, Provider, ProviderId};
use crate::settings::Settings;

const BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

#[derive(Clone, Default)]
struct ChannelInfo {
    chatroom_id: Option<u64>,
    playback_url: Option<String>,
    display_name: String,
}

#[derive(Default)]
pub struct Kick {
    http: reqwest::Client,
    settings: Option<Arc<RwLock<Settings>>>,
    cache: Mutex<HashMap<String, ChannelInfo>>,
}

#[derive(Deserialize)]
struct ChannelResp {
    #[allow(dead_code)]
    id: Option<u64>,
    playback_url: Option<String>,
    user: Option<KickUser>,
    livestream: Option<Livestream>,
    chatroom: Option<Chatroom>,
}
#[derive(Deserialize)]
struct KickUser {
    username: Option<String>,
    profile_pic: Option<String>,
}
#[derive(Deserialize)]
struct Chatroom {
    id: Option<u64>,
}
#[derive(Deserialize)]
struct Livestream {
    is_live: Option<bool>,
    session_title: Option<String>,
    viewer_count: Option<u64>,
    created_at: Option<String>,
    thumbnail: Option<Thumb>,
    categories: Option<Vec<Category>>,
}
#[derive(Deserialize)]
struct Thumb {
    url: Option<String>,
}
#[derive(Deserialize)]
struct Category {
    name: Option<String>,
}

impl Kick {
    pub fn new(http: reqwest::Client, settings: Arc<RwLock<Settings>>) -> Self {
        Self { http, settings: Some(settings), cache: Mutex::new(HashMap::new()) }
    }

    async fn slugs(&self) -> Vec<String> {
        match &self.settings {
            Some(s) => s
                .read()
                .await
                .kick_channels
                .iter()
                .map(|x| x.trim().trim_start_matches('@').to_lowercase())
                .filter(|x| !x.is_empty())
                .collect(),
            None => Vec::new(),
        }
    }

    async fn fetch_channel(&self, slug: &str) -> anyhow::Result<ChannelResp> {
        let url = format!("https://kick.com/api/v2/channels/{slug}");
        let r = self
            .http
            .get(&url)
            .header("User-Agent", BROWSER_UA)
            .header("Accept", "application/json")
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .context("Kick request failed (Cloudflare may be blocking)")?;
        if !r.status().is_success() {
            return Err(anyhow!("Kick returned {} for {slug} (Cloudflare block?)", r.status()));
        }
        Ok(r.json().await?)
    }

    pub async fn chatroom_id(&self, slug: &str) -> anyhow::Result<u64> {
        if let Some(id) = self.cache.lock().await.get(slug).and_then(|c| c.chatroom_id) {
            return Ok(id);
        }
        let ch = self.fetch_channel(slug).await?;
        let id = ch.chatroom.and_then(|c| c.id).ok_or_else(|| anyhow!("no chatroom for {slug}"))?;
        self.cache.lock().await.entry(slug.to_string()).or_default().chatroom_id = Some(id);
        Ok(id)
    }
}

#[async_trait::async_trait]
impl Provider for Kick {
    fn id(&self) -> ProviderId {
        ProviderId::Kick
    }
    fn name(&self) -> &'static str {
        "Kick"
    }
    fn available(&self) -> bool {
        true
    }

    async fn account(&self) -> Option<Account> {
        // No Kick login; "connected" means the user has added channels to watch.
        let n = self.slugs().await.len();
        (n > 0).then(|| Account { id: "kick".into(), login: String::new(), display_name: format!("{n} channel{}", if n == 1 { "" } else { "s" }), avatar: None })
    }

    async fn followed_live(&self) -> anyhow::Result<Vec<LiveStream>> {
        let slugs = self.slugs().await;
        if slugs.is_empty() {
            return Ok(Vec::new());
        }
        let mut live = Vec::new();
        for slug in slugs {
            let ch = match self.fetch_channel(&slug).await {
                Ok(c) => c,
                Err(e) => {
                    tracing::warn!("Kick {slug}: {e:#}");
                    continue;
                }
            };
            let display = ch.user.as_ref().and_then(|u| u.username.clone()).unwrap_or_else(|| slug.clone());
            let avatar = ch.user.as_ref().and_then(|u| u.profile_pic.clone());
            {
                let mut cache = self.cache.lock().await;
                let e = cache.entry(slug.clone()).or_default();
                e.playback_url = ch.playback_url.clone();
                e.chatroom_id = ch.chatroom.as_ref().and_then(|c| c.id);
                e.display_name = display.clone();
            }
            if let Some(ls) = ch.livestream {
                if ls.is_live == Some(true) {
                    live.push(LiveStream {
                        provider: ProviderId::Kick,
                        channel_id: slug.clone(),
                        login: slug.clone(),
                        display_name: display,
                        title: ls.session_title.unwrap_or_default(),
                        category: ls.categories.and_then(|c| c.into_iter().next()).and_then(|c| c.name).unwrap_or_default(),
                        viewers: ls.viewer_count.unwrap_or(0),
                        started_at: ls.created_at.unwrap_or_default(),
                        thumbnail: ls.thumbnail.and_then(|t| t.url),
                        avatar,
                    });
                }
            }
        }
        Ok(live)
    }

    async fn resolve_playback(&self, channel: &str) -> anyhow::Result<String> {
        if let Some(u) = self.cache.lock().await.get(channel).and_then(|c| c.playback_url.clone()) {
            return Ok(u);
        }
        let ch = self.fetch_channel(channel).await?;
        ch.playback_url.ok_or_else(|| anyhow!("{channel} is offline or has no playable stream"))
    }
}
