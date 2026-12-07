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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub login: String,
    pub display_name: String,
    pub avatar: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveStream {
    pub provider: ProviderId,
    pub channel_id: String,
    pub login: String,
    pub display_name: String,
    pub title: String,
    pub category: String,
    pub viewers: u64,
    pub started_at: String,
    pub thumbnail: Option<String>,
    pub avatar: Option<String>,
}

#[async_trait::async_trait]
pub trait Provider: Send + Sync {
    fn id(&self) -> ProviderId;
    fn name(&self) -> &'static str;
    fn available(&self) -> bool {
        true
    }
    async fn account(&self) -> Option<Account>;
    async fn followed_live(&self) -> anyhow::Result<Vec<LiveStream>>;
    async fn resolve_playback(&self, channel: &str) -> anyhow::Result<String>;
}
