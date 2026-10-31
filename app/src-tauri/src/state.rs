use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use anyhow::Context;
use serde::Serialize;
use tauri::{AppHandle, Manager};
use tokio::sync::{Mutex, Notify, RwLock};

use crate::providers::{kick::Kick, twitch::Twitch, youtube::YouTube, Account, LiveStream, Provider, ProviderId};
use crate::chat::ChatHub;
use crate::summary::History;
use crate::settings::Settings;

/// Last known result of polling one provider.
#[derive(Debug, Clone, Default)]
pub struct PollResult {
    pub live: Vec<LiveStream>,
    pub error: Option<String>,
    /// Unix ms of the last successful poll.
    pub last_ok: Option<i64>,
}

/// What the UI sees for one provider (= one dashboard section).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderStatus {
    pub id: ProviderId,
    pub name: &'static str,
    /// false = provider not built yet (shows a "coming in phase N" section).
    pub available: bool,
    pub account: Option<Account>,
    pub live: Vec<LiveStream>,
    pub error: Option<String>,
    pub last_ok: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub providers: Vec<ProviderStatus>,
}

pub struct AppState {
    pub http: reqwest::Client,
    pub settings: Arc<RwLock<Settings>>,
    pub settings_path: PathBuf,
    pub twitch: Arc<Twitch>,
    pub youtube: Arc<YouTube>,
    pub kick: Arc<Kick>,
    /// Dashboard section order = this order.
    pub providers: Vec<Arc<dyn Provider>>,
    pub results: RwLock<HashMap<ProviderId, PollResult>>,
    /// Wakes the poller early (force refresh, login, settings change).
    pub poke: Notify,
    /// Native chat connections, shared by the drawer and channel windows.
    pub chat: ChatHub,
    /// Open channel-window keys; last = most recently focused (audio).
    pub channel_windows: Mutex<Vec<String>>,
    /// Per-channel live history for the summary panel.
    pub summary: Mutex<HashMap<String, History>>,
}

impl AppState {
    pub fn load(app: &AppHandle) -> anyhow::Result<Self> {
        let config_dir = app.path().app_config_dir().context("no config dir")?;
        let settings_path = Settings::path(&config_dir);
        let settings = Arc::new(RwLock::new(Settings::load(&settings_path)));

        let http = reqwest::Client::builder()
            .user_agent(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
            )
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(20))
            .gzip(true)
            .build()?;

        let twitch = Arc::new(Twitch::new(http.clone(), settings.clone()));
        let youtube = Arc::new(YouTube::new(http.clone(), settings.clone()));
        let kick = Arc::new(Kick::new(http.clone(), settings.clone()));
        let providers: Vec<Arc<dyn Provider>> =
            vec![twitch.clone(), youtube.clone(), kick.clone()];

        Ok(Self {
            http,
            settings,
            settings_path,
            twitch,
            youtube,
            kick,
            providers,
            results: RwLock::new(HashMap::new()),
            poke: Notify::new(),
            chat: ChatHub::default(),
            channel_windows: Mutex::new(Vec::new()),
            summary: Mutex::new(HashMap::new()),
        })
    }

    pub fn provider(&self, id: ProviderId) -> Option<Arc<dyn Provider>> {
        self.providers.iter().find(|p| p.id() == id).cloned()
    }

    pub async fn snapshot(&self) -> Snapshot {
        let results = self.results.read().await;
        let mut providers = Vec::with_capacity(self.providers.len());
        for p in &self.providers {
            let r = results.get(&p.id()).cloned().unwrap_or_default();
            let account = p.account().await;
            providers.push(ProviderStatus {
                id: p.id(),
                name: p.name(),
                available: p.available(),
                // Never show stale live tiles for a provider we're signed out of.
                live: if account.is_some() { r.live } else { Vec::new() },
                account,
                error: r.error,
                last_ok: r.last_ok,
            });
        }
        Snapshot { providers }
    }

    pub async fn save_settings(&self) -> anyhow::Result<()> {
        self.settings.read().await.save(&self.settings_path)
    }
}
