use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub twitch_client_id: String,
    pub poll_secs: u64,
    pub google_client_id: String,
    pub google_client_secret: String,
    pub youtube_exclude: Vec<String>,
    pub kick_channels: Vec<String>,
    pub favorites: Vec<String>,
    pub seventv_emotes: bool,
    pub dev_updates: bool,
    pub auto_claim_bonus: bool,
    pub close_to_tray: bool,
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
            dev_updates: false,
            auto_claim_bonus: false,
            close_to_tray: true,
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
