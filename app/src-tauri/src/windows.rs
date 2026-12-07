use std::sync::atomic::{AtomicU64, Ordering};

use anyhow::anyhow;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::state::AppState;

pub const EVENT_CHANNELS: &str = "channels:changed";
pub const EVENT_AUDIO: &str = "channel:audio";

static NEXT_WINDOW: AtomicU64 = AtomicU64::new(1);

fn label_for(key: &str) -> String {
    let safe: String = key.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':') { c } else { '-' }).collect();
    format!("chan-{safe}")
}

pub async fn open(app: &AppHandle, key: String, display_name: String) -> anyhow::Result<()> {
    if let Some(label) = window_showing(app, &key, None).await {
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.set_focus();
            focused(app, &label).await;
            return Ok(());
        }
    }

    let label = format!("chan-{}", NEXT_WINDOW.fetch_add(1, Ordering::Relaxed));
    let enc: String = url::form_urlencoded::byte_serialize(key.as_bytes()).collect();
    let name_enc: String = url::form_urlencoded::byte_serialize(display_name.as_bytes()).collect();
    let win = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(format!("index.html?channel={enc}&name={name_enc}").into()))
        .title(format!("{display_name} — Warp"))
        .inner_size(1280.0, 760.0)
        .min_inner_size(640.0, 420.0)
        .build()?;

    {
        let st = app.state::<AppState>();
        let mut open = st.channel_windows.lock().await;
        open.retain(|(l, _)| l != &label);
        open.push((label.clone(), key.clone()));
    }

    let app2 = app.clone();
    let label2 = label.clone();
    win.on_window_event(move |ev| {
        if matches!(ev, WindowEvent::Destroyed) {
            let app3 = app2.clone();
            let label3 = label2.clone();
            tauri::async_runtime::spawn(async move {
                closed(&app3, &label3).await;
            });
        }
    });

    broadcast(app).await;
    focused(app, &label).await;
    Ok(())
}

pub const SWITCHED: &str = "switched";
pub const FOCUSED_OTHER: &str = "focused";

pub async fn switch(app: &AppHandle, label: &str, key: String, display_name: String) -> anyhow::Result<&'static str> {
    if let Some(other) = window_showing(app, &key, Some(label)).await {
        if let Some(w) = app.get_webview_window(&other) {
            let _ = w.set_focus();
        }
        focused(app, &other).await;
        return Ok(FOCUSED_OTHER);
    }
    let audio = {
        let st = app.state::<AppState>();
        let mut open = st.channel_windows.lock().await;
        let entry = open.iter_mut().find(|(l, _)| l == label).ok_or_else(|| anyhow!("not a channel window"))?;
        entry.1 = key.clone();
        open.last().map(|(_, k)| k.clone())
    };
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.set_title(&format!("{display_name} — Warp"));
    }
    broadcast(app).await;
    if let Some(k) = audio {
        let _ = app.emit(EVENT_AUDIO, &k);
    }
    Ok(SWITCHED)
}

async fn window_showing(app: &AppHandle, key: &str, except: Option<&str>) -> Option<String> {
    let st = app.state::<AppState>();
    let open = st.channel_windows.lock().await;
    open.iter().find(|(l, k)| k == key && Some(l.as_str()) != except).map(|(l, _)| l.clone())
}

pub async fn open_keys(app: &AppHandle) -> Vec<String> {
    app.state::<AppState>().channel_windows.lock().await.iter().map(|(_, k)| k.clone()).collect()
}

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

pub fn open_user(app: &AppHandle, login: &str, display_name: &str) -> anyhow::Result<()> {
    let label = format!("user-{}", label_for(&format!("twitch:{}", login.to_lowercase())).trim_start_matches("chan-"));
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.set_focus();
        return Ok(());
    }
    let enc: String = url::form_urlencoded::byte_serialize(login.as_bytes()).collect();
    let name_enc: String = url::form_urlencoded::byte_serialize(display_name.as_bytes()).collect();
    WebviewWindowBuilder::new(app, &label, WebviewUrl::App(format!("index.html?panel=user&login={enc}&name={name_enc}").into()))
        .title(format!("{display_name} — Warp"))
        .inner_size(460.0, 620.0)
        .min_inner_size(380.0, 480.0)
        .build()?;
    Ok(())
}

pub async fn focused(app: &AppHandle, label: &str) {
    let key = {
        let st = app.state::<AppState>();
        let mut open = st.channel_windows.lock().await;
        let Some(i) = open.iter().position(|(l, _)| l == label) else { return };
        let entry = open.remove(i);
        let key = entry.1.clone();
        open.push(entry);
        key
    };
    let _ = app.emit(EVENT_AUDIO, &key);
}

async fn closed(app: &AppHandle, label: &str) {
    let key = {
        let st = app.state::<AppState>();
        let mut open = st.channel_windows.lock().await;
        let key = open.iter().find(|(l, _)| l == label).map(|(_, k)| k.clone());
        open.retain(|(l, _)| l != label);
        key
    };
    if let Some(k) = &key {
        app.state::<AppState>().chat.close(k).await;
    }
    broadcast(app).await;
    let next = app.state::<AppState>().channel_windows.lock().await.last().map(|(_, k)| k.clone());
    if let Some(k) = next {
        let _ = app.emit(EVENT_AUDIO, &k);
    }
}

async fn broadcast(app: &AppHandle) {
    let list = open_keys(app).await;
    let _ = app.emit(EVENT_CHANNELS, &list);
}
