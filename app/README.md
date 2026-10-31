# MultiStream v2 (Rust + Tauri)

A single pane of glass for your live streams: one dashboard with a section per
service (Twitch, YouTube, Kick, …). Video is played natively by the app (no
embeds, no iframes). Spec: `../docs/BUILD_SPEC_V2.md`.

## Status: Phases 1 & 3 done

| Works now | Coming |
|---|---|
| Twitch sign-in (browser OAuth, token in Windows Credential Manager) | Phase 4: redemptions panel (dockable / popout) |
| Live followed channels, auto-refreshed (default every 90 s) | Phase 5: YouTube · Phase 6: Kick |
| Twitch section with native low-bitrate video tiles | Phase 4: redemptions panel (dockable / popout) |
| Mute all, unmute any tile on demand, greyed muted tiles | Phase 5: YouTube · Phase 6: Kick |
| Collapsible sections, filter box, prefs persisted | Phase 7: stream summary · Phase 8: installer, tray |
| **Double-click a tile → own window (video + chat); dashboard mutes, restores on close** | |
| **Native chat (no embed): drawer on the dashboard + chat in each channel window** | |

New live channels appear in their section automatically, muted. Tiles only
decode video while they're on screen. A collapsed section plays nothing.

## One-time setup (Windows)

1. **Rust**: install from <https://rustup.rs> (default MSVC toolchain). If it
   asks for the *Visual Studio C++ Build Tools*, install them with the
   "Desktop development with C++" workload.
2. **Node.js**: you already have v24.
3. **WebView2**: already part of Windows 11.

## Run

```powershell
cd C:\Users\chapp\multistream\app
npm install
npm run app:dev        # first run compiles the Rust core: a few minutes
```

Then click **Settings** (gear), paste your existing **Twitch Client ID** (the same
app as v1 works: its redirect URL `http://localhost:47822/twitch/callback` is
unchanged), click **Connect Twitch**, and approve in your browser.

Close the old Electron app first: both use port 47822 for sign-in.

## Build an installer

```powershell
npm run app:build      # -> src-tauri\target\release\bundle\nsis\MultiStream_0.2.0_x64-setup.exe
```

## Where things live

- Settings: `%APPDATA%\com.chappy.multistream\settings.json`
- Tokens: Windows Credential Manager → *MultiStream / twitch*
- Logs: `%LOCALAPPDATA%\com.chappy.multistream\logs\multistream.<date>.log`

## Layout

```
app/
  src/                     Svelte 5 UI (the app's own UI only)
    components/            TopBar, Section (one per service), Tile, Settings
    lib/                   api.ts (all core calls), store.svelte.ts, types.ts
  src-tauri/src/
    providers/             Provider trait + twitch/ (auth, playback), youtube, kick
    hls.rs                 hls:// proxy: playlist rewrite, low-quality variant, host allowlist
    poller.rs              live-detection loop -> "live:update" events
    commands.rs            entire UI -> core API surface
    settings.rs, secrets.rs, state.rs, logging.rs
```

Checks: `npm run check` (UI types), `cargo test` / `cargo clippy` in `src-tauri`.
