//! Auto-update from GitHub Releases (`tauri-plugin-updater`).
//!
//! Endpoint, public key and Windows install mode live in `tauri.conf.json`
//! (`plugins.updater`). Releases are built, signed and uploaded by
//! `.github/workflows/release.yml`; see BUILD_SPEC_V2 §3.10.
//!
//! Flow: check shortly after launch and then every few hours. A newer release
//! is downloaded (and its signature verified) in the background, then the UI
//! is told via `update:ready`. Nothing is installed until the user clicks
//! "Restart to update", so an update never interrupts a stream.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

pub const EVENT_READY: &str = "update:ready";
const FIRST_CHECK_AFTER: Duration = Duration::from_secs(30);
const CHECK_EVERY: Duration = Duration::from_secs(6 * 3600);

struct Pending {
    update: Update,
    bytes: Vec<u8>,
}

#[derive(Default)]
pub struct Updater {
    /// A downloaded, signature-checked update waiting for the user's go-ahead.
    pending: Mutex<Option<Pending>>,
    /// Serialises checks so the timer and "Check now" never download twice.
    busy: tokio::sync::Mutex<()>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    /// Version of the running app.
    pub current: String,
    /// Version that is downloaded and ready to install, if any.
    pub ready: Option<String>,
    /// Release notes for `ready`.
    pub notes: Option<String>,
}

impl Updater {
    pub fn status(&self, app: &AppHandle) -> UpdateStatus {
        let p = self.pending.lock().unwrap();
        UpdateStatus {
            current: app.package_info().version.to_string(),
            ready: p.as_ref().map(|p| p.update.version.clone()),
            notes: p.as_ref().and_then(|p| p.update.body.clone()),
        }
    }

    /// Check for a newer release and download it. A no-op when one is
    /// already downloaded. Errors (offline, endpoint down) are returned to the
    /// caller; the background loop only logs them.
    pub async fn check(&self, app: &AppHandle) -> anyhow::Result<UpdateStatus> {
        let _guard = self.busy.lock().await;
        let have = self.pending.lock().unwrap().is_some();
        if !have {
            if let Some(update) = app.updater()?.check().await? {
                tracing::info!("update {} available (running {}), downloading", update.version, update.current_version);
                let bytes = update.download(|_: usize, _: Option<u64>| {}, || {}).await?;
                tracing::info!("update {} downloaded and verified", update.version);
                *self.pending.lock().unwrap() = Some(Pending { update, bytes });
                let _ = app.emit(EVENT_READY, self.status(app));
            }
        }
        Ok(self.status(app))
    }

    /// Install the downloaded update and restart. On Windows the NSIS
    /// installer (passive mode) closes Warp itself, so this does not return.
    pub fn install(&self, app: &AppHandle) -> anyhow::Result<()> {
        let Some(p) = self.pending.lock().unwrap().take() else {
            anyhow::bail!("No update has been downloaded yet");
        };
        tracing::info!("installing update {}", p.update.version);
        p.update.install(p.bytes)?;
        app.restart()
    }
}

/// Background checks: once shortly after launch, then every `CHECK_EVERY`.
pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK_AFTER).await;
        loop {
            if let Err(e) = app.state::<Updater>().check(&app).await {
                tracing::info!("update check: {e:#}");
            }
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}
