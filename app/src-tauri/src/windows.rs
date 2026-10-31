//! Channel windows (spec §3.6). Clicking a dashboard tile opens the channel in
//! its own OS window (video left, chat right). While any channel window is
//! open the dashboard mutes itself; the most recently focused channel window is
//! the one with audio. Closing the last one restores the dashboard.
//!
//! The Rust side only tracks which channels are open and which is focused, and
//! broadcasts that; the mute/restore behaviour lives in the UI, which owns the
//! persisted per-tile mute state.

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::state::AppState;

pub const EVENT_CHANNELS: &str = "channels:changed";
pub const EVENT_AUDIO: &str = "channel:audio";

fn label_for(key: &str) -> String {
    // Window labels allow [a-zA-Z0-9-/:_]; keys ("twitch:login") already qualify,
    // but sanitise defensively.
    let safe: String = key.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':') { c } else { '-' }).collect();
    format!("chan-{safe}")
}

/// Open (or focus) the channel window for `key` = "provider:channel".
pub async fn open(app: &AppHandle, key: String, display_name: String) -> anyhow::Result<()> {
    let label = label_for(&key);
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.set_focus();
        focused(app, key).await;
        return Ok(());
    }

    let enc: String = url::form_urlencoded::byte_serialize(key.as_bytes()).collect();
    let name_enc: String = url::form_urlencoded::byte_serialize(display_name.as_bytes()).collect();
    let win = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(format!("index.html?channel={enc}&name={name_enc}").into()))
        .title(format!("{display_name} — MultiStream"))
        .inner_size(1280.0, 760.0)
        .min_inner_size(640.0, 420.0)
        .build()?;

    {
        let st = app.state::<AppState>();
        let mut open = st.channel_windows.lock().await;
        open.retain(|k| k != &key);
        open.push(key.clone());
    }

    let app2 = app.clone();
    let key2 = key.clone();
    win.on_window_event(move |ev| {
        if matches!(ev, WindowEvent::Destroyed) {
            let app3 = app2.clone();
            let key3 = key2.clone();
            tauri::async_runtime::spawn(async move {
                closed(&app3, &key3).await;
            });
        }
    });

    broadcast(app).await;
    focused(app, key).await;
    Ok(())
}

/// Open a standalone Redemptions window for a channel (popout).
pub fn open_redeem(app: &AppHandle, provider: &str, channel: &str, display_name: &str) -> anyhow::Result<()> {
    let label = format!("redeem-{}", label_for(&format!("{provider}:{channel}")).trim_start_matches("chan-"));
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.set_focus();
        return Ok(());
    }
    let key = format!("{provider}:{channel}");
    let enc: String = url::form_urlencoded::byte_serialize(key.as_bytes()).collect();
    let name_enc: String = url::form_urlencoded::byte_serialize(display_name.as_bytes()).collect();
    WebviewWindowBuilder::new(app, &label, WebviewUrl::App(format!("index.html?panel=redeem&channel={enc}&name={name_enc}").into()))
        .title(format!("{display_name} — Redemptions"))
        .inner_size(360.0, 640.0)
        .min_inner_size(300.0, 420.0)
        .build()?;
    Ok(())
}

/// Mark `key` as the focused (audio) channel window.
pub async fn focused(app: &AppHandle, key: String) {
    {
        let st = app.state::<AppState>();
        let mut open = st.channel_windows.lock().await;
        if open.iter().any(|k| k == &key) {
            open.retain(|k| k != &key);
            open.push(key.clone());
        }
    }
    let _ = app.emit(EVENT_AUDIO, &key);
}

async fn closed(app: &AppHandle, key: &str) {
    {
        let st = app.state::<AppState>();
        st.channel_windows.lock().await.retain(|k| k != key);
    }
    // Also drop any chat viewer the window held.
    app.state::<AppState>().chat.close(key).await;
    broadcast(app).await;
    // Hand audio to the next most-recent window, if any.
    let next = app.state::<AppState>().channel_windows.lock().await.last().cloned();
    if let Some(k) = next {
        let _ = app.emit(EVENT_AUDIO, &k);
    }
}

async fn broadcast(app: &AppHandle) {
    let list = app.state::<AppState>().channel_windows.lock().await.clone();
    let _ = app.emit(EVENT_CHANNELS, &list);
}
