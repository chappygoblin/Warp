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
    google_client_id: String,
    google_client_secret: String,
    kick_channels: Vec<String>,
}

#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> CmdResult<SettingsView> {
    let s = state.settings.read().await;
    Ok(SettingsView {
        twitch_client_id: s.twitch_client_id.clone(),
        twitch_redirect_uri: auth::REDIRECT_URI,
        poll_secs: s.poll_secs,
        google_client_id: s.google_client_id.clone(),
        google_client_secret: s.google_client_secret.clone(),
        kick_channels: s.kick_channels.clone(),
    })
}

#[tauri::command]
pub async fn save_settings(
    state: State<'_, AppState>,
    twitch_client_id: String,
    poll_secs: u64,
    google_client_id: String,
    google_client_secret: String,
    kick_channels: Vec<String>,
) -> CmdResult<()> {
    {
        let mut s = state.settings.write().await;
        s.twitch_client_id = twitch_client_id.trim().to_string();
        s.poll_secs = poll_secs.clamp(30, 900);
        s.google_client_id = google_client_id.trim().to_string();
        s.google_client_secret = google_client_secret.trim().to_string();
        s.kick_channels = kick_channels.into_iter().map(|x| x.trim().trim_start_matches('@').to_lowercase()).filter(|x| !x.is_empty()).collect();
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

// ---------- Phase 4: Twitch channel-point redemptions (user-initiated) ----------

/// Begin linking the redemptions session; returns the device code to show.
#[tauri::command]
pub async fn points_link_start(state: State<'_, AppState>) -> CmdResult<crate::providers::twitch::points::DeviceCodeView> {
    state.twitch.points.link_start().await.map_err(e2s)
}

/// Wait for the user to approve at twitch.tv/activate; returns the linked login.
#[tauri::command]
pub async fn points_link_wait(state: State<'_, AppState>) -> CmdResult<String> {
    state.twitch.points.link_wait().await.map_err(e2s)
}

#[tauri::command]
pub async fn points_unlink(state: State<'_, AppState>) -> CmdResult<()> {
    state.twitch.points.unlink().await;
    Ok(())
}

/// The channel's custom rewards + the user's balance. `linked:false` if no session.
#[tauri::command]
pub async fn rewards_list(state: State<'_, AppState>, channel: String) -> CmdResult<crate::providers::twitch::points::RewardList> {
    if state.twitch.points.linked_login().await.is_none() {
        return Ok(crate::providers::twitch::points::RewardList {
            channel_id: String::new(),
            balance: None,
            rewards: Vec::new(),
            linked: false,
        });
    }
    state.twitch.points.rewards(&channel).await.map_err(e2s)
}

/// Redeem a reward — only ever called from an explicit click in the UI.
#[tauri::command]
pub async fn redeem_reward(
    state: State<'_, AppState>,
    channel_id: String,
    reward_id: String,
    cost: u64,
    title: String,
    input: Option<String>,
) -> CmdResult<()> {
    state.twitch.points.redeem(&channel_id, &reward_id, cost, &title, input.as_deref()).await.map_err(e2s)
}

/// Pop the Redemptions panel out into its own window.
#[tauri::command]
pub async fn open_redeem(app: AppHandle, provider: ProviderId, channel: String, display_name: String) -> CmdResult<()> {
    crate::windows::open_redeem(&app, provider_key(provider), &channel, &display_name).map_err(e2s)
}

/// Login of the linked redemptions account, or null.
#[tauri::command]
pub async fn points_status(state: State<'_, AppState>) -> CmdResult<Option<String>> {
    Ok(state.twitch.points.linked_login().await)
}

/// Open a URL in the user's default browser (used by the redemptions link flow).
#[tauri::command]
pub async fn open_url(app: AppHandle, url: String) -> CmdResult<()> {
    app.opener().open_url(url, None::<&str>).map_err(|e| e2s(anyhow::anyhow!(e)))
}

// ---------- Phase 5: YouTube (Google) auth ----------

#[tauri::command]
pub async fn youtube_login(app: AppHandle, state: State<'_, AppState>) -> CmdResult<Account> {
    let opener = app.clone();
    let account = state
        .youtube
        .login(move |url| opener.opener().open_url(url, None::<&str>).map_err(|e| anyhow::anyhow!(e)))
        .await
        .map_err(e2s)?;
    state.poke.notify_one();
    push_snapshot(&app, &state).await;
    Ok(account)
}

#[tauri::command]
pub async fn youtube_logout(app: AppHandle, state: State<'_, AppState>) -> CmdResult<()> {
    state.youtube.logout().await;
    state.results.write().await.remove(&ProviderId::Youtube);
    push_snapshot(&app, &state).await;
    Ok(())
}

// ---------- Phase 7: stream summary (local stats) ----------

#[tauri::command]
pub async fn stream_summary(state: State<'_, AppState>, provider: ProviderId, channel: String) -> CmdResult<Option<crate::summary::History>> {
    let key = format!("{}:{}", provider_key(provider), channel);
    Ok(state.summary.lock().await.get(&key).cloned())
}

// ---------- Phase 8: favorites (go-live alerts) + autostart ----------

#[tauri::command]
pub async fn get_favorites(state: State<'_, AppState>) -> CmdResult<Vec<String>> {
    Ok(state.settings.read().await.favorites.clone())
}

/// Toggle a "provider:login" key in the favorites (go-live notify) set.
#[tauri::command]
pub async fn toggle_favorite(state: State<'_, AppState>, key: String, on: bool) -> CmdResult<()> {
    {
        let mut s = state.settings.write().await;
        s.favorites.retain(|k| k != &key);
        if on {
            s.favorites.push(key);
        }
    }
    state.save_settings().await.map_err(e2s)
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> CmdResult<()> {
    use tauri_plugin_autostart::ManagerExt;
    let mgr = app.autolaunch();
    if enabled {
        mgr.enable().map_err(|e| e2s(anyhow::anyhow!(e)))
    } else {
        mgr.disable().map_err(|e| e2s(anyhow::anyhow!(e)))
    }
}

#[tauri::command]
pub fn autostart_enabled(app: AppHandle) -> CmdResult<bool> {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().map_err(|e| e2s(anyhow::anyhow!(e)))
}
