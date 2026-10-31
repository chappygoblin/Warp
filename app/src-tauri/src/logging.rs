use std::sync::OnceLock;

use anyhow::Context;
use tauri::{AppHandle, Manager};
use tracing_appender::non_blocking::WorkerGuard;
use tracing_appender::rolling::{RollingFileAppender, Rotation};
use tracing_subscriber::EnvFilter;

static GUARD: OnceLock<WorkerGuard> = OnceLock::new();

/// Daily-rotating log in the app log dir (keeps 7 files).
/// Windows: %LOCALAPPDATA%\com.chappy.multistream\logs\
pub fn init(app: &AppHandle) -> anyhow::Result<()> {
    let dir = app.path().app_log_dir().context("no log dir")?;
    std::fs::create_dir_all(&dir)?;
    let appender = RollingFileAppender::builder()
        .rotation(Rotation::DAILY)
        .filename_prefix("multistream")
        .filename_suffix("log")
        .max_log_files(7)
        .build(&dir)?;
    let (writer, guard) = tracing_appender::non_blocking(appender);
    let _ = GUARD.set(guard);
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info,multistream_lib=debug")),
        )
        .with_ansi(false)
        .with_writer(writer)
        .init();
    tracing::info!(dir = %dir.display(), "MultiStream {} starting", env!("CARGO_PKG_VERSION"));
    Ok(())
}
