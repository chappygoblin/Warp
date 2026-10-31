//! Kick provider — placeholder until phase 6 (official OAuth 2.1 for chat send,
//! unofficial v2 API for the followed list + Pusher chat, manual list fallback).

use super::{Account, LiveStream, Provider, ProviderId};

#[derive(Default)]
pub struct Kick;

#[async_trait::async_trait]
impl Provider for Kick {
    fn id(&self) -> ProviderId {
        ProviderId::Kick
    }
    fn name(&self) -> &'static str {
        "Kick"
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
        anyhow::bail!("Kick playback arrives in phase 6")
    }
}
