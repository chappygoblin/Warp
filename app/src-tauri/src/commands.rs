use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;

use crate::feedback;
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
    dev_updates: bool,
    auto_claim_bonus: bool,
    close_to_tray: bool,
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
        dev_updates: s.dev_updates,
        auto_claim_bonus: s.auto_claim_bonus,
        close_to_tray: s.close_to_tray,
    })
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsInput {
    twitch_client_id: String,
    poll_secs: u64,
    google_client_id: String,
    google_client_secret: String,
    kick_channels: Vec<String>,
    seventv_emotes: Option<bool>,
    dev_updates: Option<bool>,
    auto_claim_bonus: Option<bool>,
    close_to_tray: Option<bool>,
}

#[tauri::command]
pub async fn save_settings(state: State<'_, AppState>, settings: SettingsInput) -> CmdResult<()> {
    {
        let mut s = state.settings.write().await;
        s.twitch_client_id = settings.twitch_client_id.trim().to_string();
        s.poll_secs = settings.poll_secs.clamp(30, 900);
        s.google_client_id = settings.google_client_id.trim().to_string();
        s.google_client_secret = settings.google_client_secret.trim().to_string();
        if let Some(v) = settings.seventv_emotes {
            s.seventv_emotes = v;
        }
        if let Some(v) = settings.dev_updates {
            s.dev_updates = v;
        }
        if let Some(v) = settings.auto_claim_bonus {
            s.auto_claim_bonus = v;
        }
        if let Some(v) = settings.close_to_tray {
            s.close_to_tray = v;
        }
        s.kick_channels = settings.kick_channels.into_iter().map(|x| x.trim().trim_start_matches('@').to_lowercase()).filter(|x| !x.is_empty()).collect();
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
    let account = state.twitch.login(&app).await.map_err(e2s)?;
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


#[tauri::command]
pub async fn open_channel(app: AppHandle, provider: ProviderId, channel: String, display_name: String) -> CmdResult<()> {
    let key = format!("{}:{}", provider_key(provider), channel);
    crate::windows::open(&app, key, display_name).await.map_err(e2s)
}

#[tauri::command]
pub async fn channel_focused(app: AppHandle, window: tauri::WebviewWindow) -> CmdResult<()> {
    crate::windows::focused(&app, window.label()).await;
    Ok(())
}

#[tauri::command]
pub async fn channel_switch(app: AppHandle, window: tauri::WebviewWindow, provider: ProviderId, channel: String, display_name: String) -> CmdResult<String> {
    let key = format!("{}:{}", provider_key(provider), channel);
    crate::windows::switch(&app, window.label(), key, display_name).await.map(str::to_string).map_err(e2s)
}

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


#[tauri::command]
pub async fn points_link_start(state: State<'_, AppState>) -> CmdResult<crate::providers::twitch::points::DeviceCodeView> {
    let r = state.twitch.points.link_start().await;
    if let Err(e) = &r {
        tracing::warn!("rewards link start failed: {e:#}");
    }
    r.map_err(e2s)
}

#[tauri::command]
pub async fn points_link_wait(state: State<'_, AppState>) -> CmdResult<String> {
    let r = state.twitch.points.link_wait().await;
    if let Err(e) = &r {
        tracing::warn!("rewards link failed: {e:#}");
    }
    r.map_err(e2s)
}

#[tauri::command]
pub async fn points_expired(state: State<'_, AppState>) -> CmdResult<Option<String>> {
    Ok(state.twitch.points.expired_login().await)
}

#[tauri::command]
pub async fn points_unlink(state: State<'_, AppState>) -> CmdResult<()> {
    state.twitch.points.unlink().await;
    Ok(())
}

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

#[tauri::command]
pub async fn open_redeem(app: AppHandle, provider: ProviderId, channel: String, display_name: String) -> CmdResult<()> {
    crate::windows::open_redeem(&app, provider_key(provider), &channel, &display_name).map_err(e2s)
}

#[tauri::command]
pub async fn points_status(state: State<'_, AppState>) -> CmdResult<Option<String>> {
    Ok(state.twitch.points.linked_login().await)
}

#[tauri::command]
pub async fn bonus_claimed(state: State<'_, AppState>) -> CmdResult<u64> {
    Ok(state.twitch.points.bonus_claimed())
}


#[tauri::command]
pub async fn user_card(state: State<'_, AppState>, login: String) -> CmdResult<crate::providers::twitch::usercard::UserCard> {
    state.twitch.user_card(&login).await.map_err(e2s)
}

#[tauri::command]
pub async fn open_user(app: AppHandle, login: String, display_name: String) -> CmdResult<()> {
    crate::windows::open_user(&app, &login, &display_name).map_err(e2s)
}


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

#[tauri::command]
pub async fn twitch_web_set(state: State<'_, AppState>, token: String) -> CmdResult<String> {
    state.twitch.web.set(&token).await.map_err(e2s)
}

#[tauri::command]
pub async fn twitch_web_login(app: AppHandle, state: State<'_, AppState>) -> CmdResult<String> {
    state.twitch.web.login_via_window(&app).await.map_err(e2s)
}

#[tauri::command]
pub async fn twitch_web_clear(state: State<'_, AppState>) -> CmdResult<()> {
    state.twitch.web.clear().await;
    Ok(())
}

#[tauri::command]
pub async fn open_url(app: AppHandle, url: String) -> CmdResult<()> {
    app.opener().open_url(url, None::<&str>).map_err(|e| e2s(anyhow::anyhow!(e)))
}

/// Open GitHub's New issue form pre-filled with the report. The link is built
/// here so the UI never assembles URLs, and the returned URL is the one that
/// was opened.
#[tauri::command]
pub async fn open_feedback(app: AppHandle, kind: feedback::Kind, title: String, body: String) -> CmdResult<String> {
    let version = app.package_info().version.to_string();
    let url = feedback::issue_url(kind, &title, &body, &version).map_err(e2s)?;
    app.opener().open_url(url.clone(), None::<&str>).map_err(|e| e2s(anyhow::anyhow!(e)))?;
    tracing::info!("opened a pre-filled {} issue on {}", kind.label(), feedback::REPO);
    Ok(url)
}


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


#[tauri::command]
pub async fn stream_summary(state: State<'_, AppState>, provider: ProviderId, channel: String) -> CmdResult<Option<crate::summary::History>> {
    let key = format!("{}:{}", provider_key(provider), channel);
    Ok(state.summary.lock().await.get(&key).cloned())
}


#[tauri::command]
pub async fn get_favorites(state: State<'_, AppState>) -> CmdResult<Vec<String>> {
    Ok(state.settings.read().await.favorites.clone())
}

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


#[tauri::command]
pub async fn update_status(app: AppHandle, upd: State<'_, crate::updater::Updater>) -> CmdResult<crate::updater::UpdateStatus> {
    Ok(upd.status(&app).await)
}

#[tauri::command]
pub async fn update_check(app: AppHandle, upd: State<'_, crate::updater::Updater>) -> CmdResult<crate::updater::UpdateStatus> {
    upd.check(&app).await.map_err(e2s)
}

#[tauri::command]
pub async fn update_install(app: AppHandle, state: State<'_, AppState>, upd: State<'_, crate::updater::Updater>) -> CmdResult<()> {
    let dev = state.settings.read().await.dev_updates;
    upd.install(&app, dev).map_err(e2s)
}
