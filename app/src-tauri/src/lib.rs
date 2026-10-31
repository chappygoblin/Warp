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
mod windows;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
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
            poller::spawn(handle);
            Ok(())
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running MultiStream");
}
