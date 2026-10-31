//! Streaming-service providers. Each service implements `Provider`; the
//! dashboard renders one section per provider in `AppState::providers` order.
//! Adding a service = add a module here + push it in `AppState::load`.
//!
//! The trait grows per build phase (spec §6): chat (phase 3), rewards/redeem
//! (phase 4), watch_tick/claim_bonus (phase 2). Optional capabilities get
//! default impls so providers that lack them (YouTube/Kick for points) need
//! no code.

pub mod kick;
pub mod twitch;
pub mod youtube;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderId {
    Twitch,
    Youtube,
    Kick,
}

/// The signed-in user for a provider.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub login: String,
    pub display_name: String,
    pub avatar: Option<String>,
}

/// One live channel, normalised across providers.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveStream {
    pub provider: ProviderId,
    pub channel_id: String,
    /// URL-safe channel handle (Twitch login, Kick slug, YouTube channel id).
    pub login: String,
    pub display_name: String,
    pub title: String,
    pub category: String,
    pub viewers: u64,
    /// RFC 3339 start time.
    pub started_at: String,
    pub thumbnail: Option<String>,
    pub avatar: Option<String>,
}

#[async_trait::async_trait]
pub trait Provider: Send + Sync {
    fn id(&self) -> ProviderId;
    fn name(&self) -> &'static str;
    /// false = not implemented yet; the UI shows a placeholder section.
    fn available(&self) -> bool {
        true
    }
    /// The signed-in account, or None if not connected.
    async fn account(&self) -> Option<Account>;
    /// Channels the user follows that are live right now.
    async fn followed_live(&self) -> anyhow::Result<Vec<LiveStream>>;
    /// Upstream HLS master playlist URL for a live channel.
    async fn resolve_playback(&self, channel: &str) -> anyhow::Result<String>;
}
