# CHANGES_14 — v2 Phase 8: go-live alerts, tray, start-with-Windows

Date: 2026-10-31. Spec: `docs/BUILD_SPEC_V2.md` phase 8.

## What was built
- **Go-live alerts**: a ★ on each tile marks a channel favorite (persisted in
  `settings.favorites`). The poller tracks the live edge per provider and fires
  a desktop notification ("<name> is live") when a favorite newly goes live —
  primed on the first poll so startup doesn't alert on everything, and
  re-alerts on a later restream. (`tauri-plugin-notification`.)
- **System tray** (`src/tray.rs`): tray icon with Show / Quit; left-click
  reveals the dashboard. Closing the main window **hides to the tray** instead
  of quitting, so the app keeps running.
- **Start with Windows**: `tauri-plugin-autostart`; a Settings toggle enables
  launch at sign-in with `--minimized`, which starts hidden in the tray.
- Commands: `get_favorites`, `toggle_favorite`, `set_autostart`,
  `autostart_enabled`. Capability gains notification + autostart permissions;
  `tauri` gains the `tray-icon` feature.

## Verified (Linux sandbox)
- `cargo test` 12/12; `cargo clippy` clean; `cargo build` links (with the new
  plugins + tray); `npm run check` 0/0; `npm run build` OK.

## NOT verified (needs the user's PC)
1. Favoriting a channel, then it going live → a Windows notification.
2. Tray icon appears; close-to-tray; Show/Quit; left-click reveals.
3. Start-with-Windows toggle persists and launches minimised at login.

## Notes
- Notifications need Windows notification permission (first one may prompt).
- This completes phases 1–8 (phase 2 was removed). Next is the Liquid Glass UI
  overhaul, then hands-on testing.
