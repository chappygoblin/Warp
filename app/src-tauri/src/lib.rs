//! MultiStream v2 — Rust core.
//!
//! Layout:
//! - `providers/` — one module per streaming service behind the `Provider` trait.
//! - `poller`     — background live-detection loop, pushes `live:update` events.
//! - `hls`        — `hls://` custom protocol: proxies + rewrites HLS playlists so the
//!   UI's own <video> element plays streams natively (no embeds).
//! - `commands`   — the entire UI -> core API surface (keep it narrow).
//! - `settings` / `secrets` — JSON settings file + Windows Credential Manager tokens.

mod chat;
mod chatmsg;
mod commands;
mod hls;
mod logging;
mod poller;
mod providers;
mod secrets;
mod settings;
mod state;
mod summary;
mod tray;
mod windows;

use tauri::{Manager, WindowEvent};

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .register_asynchronous_uri_scheme_protocol("hls", |ctx, request, responder| {
            let http = ctx.app_handle().state::<state::AppState>().http.clone();
            tauri::async_runtime::spawn(async move {
                responder.respond(hls::handle(&http, request).await);
            });
        })
        .setup(|app| {
            let handle = app.handle().clone();
            if let Err(e) = logging::init(&handle) {
                eprintln!("logging init failed: {e:#}");
            }
            let st = state::AppState::load(&handle)?;
            app.manage(st);
            tray::build(&handle)?;
            // Start minimised to tray when launched at login.
            if std::env::args().any(|a| a == "--minimized") {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }
            poller::spawn(handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the main window hides it to the tray instead of quitting.
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_snapshot,
            commands::get_settings,
            commands::save_settings,
            commands::get_ui_prefs,
            commands::set_ui_prefs,
            commands::twitch_login,
            commands::twitch_logout,
            commands::force_poll,
            commands::playback_url,
            commands::open_channel,
            commands::channel_focused,
            commands::chat_open,
            commands::chat_close,
            commands::chat_send,
            commands::points_link_start,
            commands::points_link_wait,
            commands::points_unlink,
            commands::rewards_list,
            commands::redeem_reward,
            commands::open_redeem,
            commands::points_status,
            commands::open_url,
            commands::youtube_login,
            commands::youtube_logout,
            commands::stream_summary,
            commands::toggle_favorite,
            commands::get_favorites,
            commands::set_autostart,
            commands::autostart_enabled,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MultiStream");
}
