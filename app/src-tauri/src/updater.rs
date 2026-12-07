use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

pub const EVENT_READY: &str = "update:ready";
const FIRST_CHECK_AFTER: Duration = Duration::from_secs(30);
const CHECK_EVERY: Duration = Duration::from_secs(6 * 3600);
const STABLE_MANIFEST: &str = "/releases/latest/download/";
// Not `dev`: GitHub will not let a tag name from an immutable release be reused,
// and the first `dev` prerelease was published immutable.
const DEV_TAG: &str = "dev-build";

struct Pending {
    update: Update,
    bytes: Vec<u8>,
    dev: bool,
}

#[derive(Default)]
pub struct Updater {
    pending: Mutex<Option<Pending>>,
    busy: tokio::sync::Mutex<()>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub current: String,
    pub ready: Option<String>,
    pub notes: Option<String>,
}

async fn dev_enabled(app: &AppHandle) -> bool {
    let dev = app.state::<crate::state::AppState>().settings.read().await.dev_updates;
    dev
}

fn dev_manifest(app: &AppHandle) -> anyhow::Result<Url> {
    let configured = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("endpoints"))
        .and_then(|e| e.as_array())
        .and_then(|e| e.first())
        .and_then(|e| e.as_str())
        .ok_or_else(|| anyhow::anyhow!("plugins.updater.endpoints is empty"))?;
    if !configured.contains(STABLE_MANIFEST) {
        anyhow::bail!("plugins.updater.endpoints has no stable manifest URL to derive the dev channel from");
    }
    let url = configured.replace(STABLE_MANIFEST, &format!("/releases/download/{DEV_TAG}/"));
    Ok(Url::parse(&url)?)
}

impl Updater {
    pub async fn status(&self, app: &AppHandle) -> UpdateStatus {
        let dev = dev_enabled(app).await;
        let p = self.pending.lock().unwrap();
        let ready = p.as_ref().filter(|p| p.dev == dev);
        UpdateStatus {
            current: app.package_info().version.to_string(),
            ready: ready.map(|p| p.update.version.clone()),
            notes: ready.and_then(|p| p.update.body.clone()),
        }
    }

    pub async fn check(&self, app: &AppHandle) -> anyhow::Result<UpdateStatus> {
        let _guard = self.busy.lock().await;
        let dev = dev_enabled(app).await;

        let have = {
            let mut slot = self.pending.lock().unwrap();
            if slot.as_ref().is_some_and(|p| p.dev != dev) {
                tracing::info!("update channel changed; discarding the downloaded update");
                *slot = None;
            }
            slot.is_some()
        };

        if !have {
            let mut builder = app.updater_builder();
            if dev {
                builder = builder.endpoints(vec![dev_manifest(app)?])?;
            }
            if let Some(update) = builder.build()?.check().await? {
                tracing::info!(
                    "update {} available on the {} channel (running {}), downloading",
                    update.version,
                    if dev { "dev" } else { "stable" },
                    update.current_version
                );
                let bytes = update.download(|_: usize, _: Option<u64>| {}, || {}).await?;
                tracing::info!("update {} downloaded and verified", update.version);
                *self.pending.lock().unwrap() = Some(Pending { update, bytes, dev });
                let status = self.status(app).await;
                let _ = app.emit(EVENT_READY, status);
            }
        }
        Ok(self.status(app).await)
    }

    pub fn install(&self, app: &AppHandle, dev: bool) -> anyhow::Result<()> {
        let Some(p) = self.pending.lock().unwrap().take() else {
            anyhow::bail!("No update has been downloaded yet");
        };
        if p.dev != dev {
            anyhow::bail!("That update was downloaded for the other update channel; check again");
        }
        tracing::info!("installing update {} ({})", p.update.version, if dev { "dev" } else { "stable" });
        p.update.install(p.bytes)?;
        app.restart()
    }
}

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
