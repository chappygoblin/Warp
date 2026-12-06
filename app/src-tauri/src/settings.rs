use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// Non-secret settings, persisted as JSON in the app config dir.
/// Tokens are NOT stored here — see `secrets.rs`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// Public Client ID of the user's own Twitch developer app.
    pub twitch_client_id: String,
    /// Live-detection poll interval in seconds (min 30).
    pub poll_secs: u64,
    /// Google OAuth desktop client (YouTube). Secret is non-confidential (PKCE).
    pub google_client_id: String,
    pub google_client_secret: String,
    /// YouTube channelIds never swept for live status.
    pub youtube_exclude: Vec<String>,
    /// Kick channel slugs to watch (manual list; Kick has no followed API here).
    pub kick_channels: Vec<String>,
    /// Channel keys ("provider:login") to notify on when they go live.
    pub favorites: Vec<String>,
    /// Show 7TV emotes in Twitch chat (third-party service; off by default).
    pub seventv_emotes: bool,
    /// Opaque UI preferences blob owned by the frontend
    /// (section order/collapse, unmuted tiles, ...).
    pub ui: serde_json::Value,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            twitch_client_id: String::new(),
            poll_secs: 90,
            google_client_id: String::new(),
            google_client_secret: String::new(),
            youtube_exclude: Vec::new(),
            kick_channels: Vec::new(),
            favorites: Vec::new(),
            seventv_emotes: false,
            ui: serde_json::Value::Null,
        }
    }
}

impl Settings {
    pub fn path(config_dir: &Path) -> PathBuf {
        config_dir.join("settings.json")
    }

    pub fn load(path: &Path) -> Self {
        match std::fs::read_to_string(path) {
            Ok(s) => serde_json::from_str(&s).unwrap_or_else(|e| {
                tracing::warn!("settings.json unreadable ({e}); using defaults");
                Self::default()
            }),
            Err(_) => Self::default(),
        }
    }

    /// Atomic-ish save: write a temp file then rename over the original.
    pub fn save(&self, path: &Path) -> anyhow::Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self)?)?;
        std::fs::rename(&tmp, path)?;
        Ok(())
    }
}
