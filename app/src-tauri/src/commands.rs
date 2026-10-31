//! The entire UI -> core API surface. Keep this file narrow and auditable:
//! the UI can never read tokens or fetch arbitrary URLs.

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;

use crate::hls;
use crate::poller::EVENT_LIVE;
use crate::providers::{twitch::auth, Account, ProviderId};
use crate::state::{AppState, Snapshot};

type CmdResult<T> = Result<T, String>;

fn e2s(e: anyhow::Error) -> String {
    format!("{e:#}")
}

async fn push_snapshot(app: &AppHandle, st: &AppState) {
    let _ = app.emit(EVENT_LIVE, &st.snapshot().await);
}

#[tauri::command]
pub async fn get_snapshot(state: State<'_, AppState>) -> CmdResult<Snapshot> {
    Ok(state.snapshot().await)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    twitch_client_id: String,
    twitch_redirect_uri: &'static str,
    poll_secs: u64,
}

#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> CmdResult<SettingsView> {
    let s = state.settings.read().await;
    Ok(SettingsView {
        twitch_client_id: s.twitch_client_id.clone(),
        twitch_redirect_uri: auth::REDIRECT_URI,
        poll_secs: s.poll_secs,
    })
}

#[tauri::command]
pub async fn save_settings(state: State<'_, AppState>, twitch_client_id: String, poll_secs: u64) -> CmdResult<()> {
    {
        let mut s = state.settings.write().await;
        s.twitch_client_id = twitch_client_id.trim().to_string();
        s.poll_secs = poll_secs.clamp(30, 900);
    }
    state.save_settings().await.map_err(e2s)?;
    state.poke.notify_one();
    Ok(())
}

#[tauri::command]
pub async fn get_ui_prefs(state: State<'_, AppState>) -> CmdResult<serde_json::Value> {
    Ok(state.settings.read().await.ui.clone())
}

#[tauri::command]
pub async fn set_ui_prefs(state: State<'_, AppState>, prefs: serde_json::Value) -> CmdResult<()> {
    state.settings.write().await.ui = prefs;
    state.save_settings().await.map_err(e2s)
}

#[tauri::command]
pub async fn twitch_login(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Account> {
    let opener = app.clone();
    let account = state
        .twitch
        .login(move |url| opener.opener().open_url(url, None::<&str>).map_err(|e| anyhow::anyhow!(e)))
        .await
        .map_err(e2s)?;
    state.poke.notify_one();
    push_snapshot(&app, &state).await;
    Ok(account)
}

#[tauri::command]
pub async fn twitch_logout(app: AppHandle, state: State<'_, AppState>) -> CmdResult<()> {
    state.twitch.logout().await;
    state.results.write().await.remove(&ProviderId::Twitch);
    push_snapshot(&app, &state).await;
    Ok(())
}

#[tauri::command]
pub async fn force_poll(state: State<'_, AppState>) -> CmdResult<()> {
    state.poke.notify_one();
    Ok(())
}

/// Returns a proxied (`hls://`) master playlist URL the UI can hand to hls.js.
/// `quality`: "low" = lowest video rendition only (dashboard tiles), anything
/// else = full ladder (channel window, phase 3).
#[tauri::command]
pub async fn playback_url(
    state: State<'_, AppState>,
    provider: ProviderId,
    channel: String,
    quality: String,
) -> CmdResult<String> {
    let p = state.provider(provider).ok_or("unknown provider")?;
    let upstream = p.resolve_playback(&channel).await.map_err(e2s)?;
    Ok(hls::proxied(&upstream, quality == "low"))
}

// ---------- Phase 3: channel windows + native chat ----------

/// Open (or focus) a channel in its own window.
#[tauri::command]
pub async fn open_channel(app: AppHandle, provider: ProviderId, channel: String, display_name: String) -> CmdResult<()> {
    let key = format!("{}:{}", provider_key(provider), channel);
    crate::windows::open(&app, key, display_name).await.map_err(e2s)
}

/// A channel window reports it gained focus (becomes the audio window).
#[tauri::command]
pub async fn channel_focused(app: AppHandle, provider: ProviderId, channel: String) -> CmdResult<()> {
    let key = format!("{}:{}", provider_key(provider), channel);
    crate::windows::focused(&app, key).await;
    Ok(())
}

#[tauri::command]
pub async fn chat_open(app: AppHandle, state: State<'_, AppState>, provider: ProviderId, channel: String) -> CmdResult<()> {
    let key = format!("{}:{}", provider_key(provider), channel);
    state.chat.open(&app, key).await.map_err(e2s)
}

#[tauri::command]
pub async fn chat_close(state: State<'_, AppState>, provider: ProviderId, channel: String) -> CmdResult<()> {
    state.chat.close(&format!("{}:{}", provider_key(provider), channel)).await;
    Ok(())
}

#[tauri::command]
pub async fn chat_send(state: State<'_, AppState>, provider: ProviderId, channel: String, text: String) -> CmdResult<()> {
    state.chat.send(&format!("{}:{}", provider_key(provider), channel), &text).await.map_err(e2s)
}

fn provider_key(p: ProviderId) -> &'static str {
    match p {
        ProviderId::Twitch => "twitch",
        ProviderId::Youtube => "youtube",
        ProviderId::Kick => "kick",
    }
}
