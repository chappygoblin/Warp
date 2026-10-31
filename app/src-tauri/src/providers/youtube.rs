//! YouTube provider — placeholder until phase 5 (port of the v1 Google OAuth +
//! quota-free `/live` page detection, which also yields `hlsManifestUrl`).

use super::{Account, LiveStream, Provider, ProviderId};

#[derive(Default)]
pub struct YouTube;

#[async_trait::async_trait]
impl Provider for YouTube {
    fn id(&self) -> ProviderId {
        ProviderId::Youtube
    }
    fn name(&self) -> &'static str {
        "YouTube"
    }
    fn available(&self) -> bool {
        false
    }
    async fn account(&self) -> Option<Account> {
        None
    }
    async fn followed_live(&self) -> anyhow::Result<Vec<LiveStream>> {
        Ok(Vec::new())
    }
    async fn resolve_playback(&self, _channel: &str) -> anyhow::Result<String> {
        anyhow::bail!("YouTube playback arrives in phase 5")
    }
}
