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
    seventv_emotes: bool,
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
        seventv_emotes: s.seventv_emotes,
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
    seventv_emotes: Option<bool>,
) -> CmdResult<()> {
    {
        let mut s = state.settings.write().await;
        s.twitch_client_id = twitch_client_id.trim().to_string();
        s.poll_secs = poll_secs.clamp(30, 900);
        s.google_client_id = google_client_id.trim().to_string();
        s.google_client_secret = google_client_secret.trim().to_string();
        if let Some(v) = seventv_emotes {
            s.seventv_emotes = v;
        }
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
/// Identified by the calling window, since its channel can change (§3.4.1).
#[tauri::command]
pub async fn channel_focused(app: AppHandle, window: tauri::WebviewWindow) -> CmdResult<()> {
    crate::windows::focused(&app, window.label()).await;
    Ok(())
}

/// Quick switch (§3.4.1): the calling channel window changes channel in place.
/// Returns "switched", or "focused" if another window already showed it.
#[tauri::command]
pub async fn channel_switch(app: AppHandle, window: tauri::WebviewWindow, provider: ProviderId, channel: String, display_name: String) -> CmdResult<String> {
    let key = format!("{}:{}", provider_key(provider), channel);
    crate::windows::switch(&app, window.label(), key, display_name).await.map(str::to_string).map_err(e2s)
}

/// Channel keys of all open channel windows.
#[tauri::command]
pub async fn channel_windows(app: AppHandle) -> CmdResult<Vec<String>> {
    Ok(crate::windows::open_keys(&app).await)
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
pub async fn chat_send(state: State<'_, AppState>, provider: ProviderId, channel: String, text: String, reply_to: Option<String>) -> CmdResult<()> {
    state.chat.send(&format!("{}:{}", provider_key(provider), channel), &text, reply_to.as_deref()).await.map_err(e2s)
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

/// Login whose Twitch session ended and hasn't been reconnected, or null.
#[tauri::command]
pub async fn points_expired(state: State<'_, AppState>) -> CmdResult<Option<String>> {
    Ok(state.twitch.points.expired_login().await)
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
    prompt: Option<String>,
    input: Option<String>,
) -> CmdResult<()> {
    let prompt = prompt.unwrap_or_default();
    state.twitch.points.redeem(&channel_id, &reward_id, cost, &title, &prompt, input.as_deref()).await.map_err(e2s)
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

// ---------- User card (click a name in Twitch chat) ----------

#[tauri::command]
pub async fn user_card(state: State<'_, AppState>, login: String) -> CmdResult<crate::providers::twitch::usercard::UserCard> {
    state.twitch.user_card(&login).await.map_err(e2s)
}

/// Open (or focus) the user-card window for a Twitch login.
#[tauri::command]
pub async fn open_user(app: AppHandle, login: String, display_name: String) -> CmdResult<()> {
    crate::windows::open_user(&app, &login, &display_name).map_err(e2s)
}

// ---------- Twitch ad-free (web session) for subscribed channels ----------

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebSessionView {
    pub login: String,
    pub rejected: bool,
}

#[tauri::command]
pub async fn twitch_web_status(state: State<'_, AppState>) -> CmdResult<Option<WebSessionView>> {
    Ok(state.twitch.web.status().await.map(|(login, rejected)| WebSessionView { login, rejected }))
}

/// Validate + save a pasted twitch.tv auth-token. Returns the login.
#[tauri::command]
pub async fn twitch_web_set(state: State<'_, AppState>, token: String) -> CmdResult<String> {
    state.twitch.web.set(&token).await.map_err(e2s)
}

/// Opens an isolated twitch.tv sign-in window and captures the ad-free
/// session cookie automatically once the user finishes signing in there.
/// Returns the login. See webauth.rs for why this needs its own window.
#[tauri::command]
pub async fn twitch_web_login(app: AppHandle, state: State<'_, AppState>) -> CmdResult<String> {
    state.twitch.web.login_via_window(&app).await.map_err(e2s)
}

#[tauri::command]
pub async fn twitch_web_clear(state: State<'_, AppState>) -> CmdResult<()> {
    state.twitch.web.clear().await;
    Ok(())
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

// ---------- auto-update (see updater.rs) ----------

#[tauri::command]
pub fn update_status(app: AppHandle, upd: State<'_, crate::updater::Updater>) -> CmdResult<crate::updater::UpdateStatus> {
    Ok(upd.status(&app))
}

/// "Check for updates" in Settings: checks now and downloads if newer.
#[tauri::command]
pub async fn update_check(app: AppHandle, upd: State<'_, crate::updater::Updater>) -> CmdResult<crate::updater::UpdateStatus> {
    upd.check(&app).await.map_err(e2s)
}

/// "Restart to update": installs the downloaded update; Warp closes and reopens.
#[tauri::command]
pub fn update_install(app: AppHandle, upd: State<'_, crate::updater::Updater>) -> CmdResult<()> {
    upd.install(&app).map_err(e2s)
}
