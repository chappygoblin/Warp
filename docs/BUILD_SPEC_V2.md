# MultiStream v2 — Build Spec

A personal Windows desktop app, **written in Rust**, that is a single pane of
glass for every stream you follow on Twitch, YouTube, Kick and any service
added later. One dashboard, a section per service. The app renders its **own**
video and chat: no embeds, no iframes, nothing that looks like Twitch.

Supersedes `docs/BUILD_SPEC.md` + `BUILD_SPEC_ADDENDUM_1.md`. Gap analysis
versus the old Electron build: `docs/ALIGNMENT_REVIEW.md`. Progress logs:
`docs/CHANGES_8.md` (phase 1), `docs/CHANGES_9.md` (phase 3).

## Decisions locked with the user

- **2026-10-31:** Rust core + Tauri v2 shell (not pure-native, not Electron);
  Svelte 5 UI. Drop the old YouTube-VOD and Netflix/Widevine tabs. Summary =
  local stats first, optional AI later. Kick followed list via its unofficial
  API with a manual list as fallback. With several channel windows open, only
  the most recently focused one plays audio.
- **2026-10-31 — scope cut:** the **background watch-time simulation** and the
  **automatic/invisible channel-point claiming** that earlier drafts and the
  old Electron app included are **removed from the project and will not be
  built.** Reporting watch time or claiming rewards for streams you are not
  actually watching misrepresents engagement to Twitch and its advertisers and
  earns viewer rewards without viewing, so it is out of scope regardless of
  account or scale. Everything the app does is tied to streams you are actually
  watching in it. See `docs/ALIGNMENT_REVIEW.md` for the detail. The old
  Electron miner in `src/` is left in history but is not carried forward.

## 1. Stack

- **Rust core, Tauri v2 shell.** Networking, auth, live polling, chat
  connections and HLS proxying run in Rust (`tokio`). The UI is the app's own
  HTML/CSS in WebView2; no third-party page is ever loaded.
- UI: Svelte 5 + TypeScript.
- Crates: `tauri 2`, `tokio`, `reqwest` (rustls), `tokio-tungstenite` (chat),
  `serde`, `keyring` (tokens in Windows Credential Manager), `tracing` +
  rolling file logs; later `kick-api`. (SQLite is deferred until there is data
  worth querying — chat history/search; settings are JSON for now.)
- Packaging: Tauri bundler → NSIS installer, Windows x64.

## 2. Provider model

Each service implements one Rust trait, so adding a service = one module + one
dashboard section. Optional methods (chat send, rewards) have default impls.

```rust
trait Provider {
    fn id(&self) -> ProviderId;                        // twitch | youtube | kick | …
    fn name(&self) -> &str;
    fn available(&self) -> bool;                        // false → placeholder section
    async fn account(&self) -> Option<Account>;
    async fn followed_live(&self) -> Vec<LiveStream>;   // live detection
    async fn resolve_playback(&self, ch) -> String;     // native HLS master url
    // later phases: chat(ch), send_chat(ch,msg), rewards(ch), redeem(ch,reward,input)
}
```

| Capability | Twitch | YouTube | Kick |
|---|---|---|---|
| Auth | Helix OAuth (your app) | Google OAuth PKCE (reuse v1) | Kick OAuth 2.1 PKCE |
| Followed / live | Helix `streams/followed` (official) | subs + quota-free `/live` HTML (reuse v1) | unofficial v2 list, manual fallback |
| Playback | GQL PlaybackAccessToken → usher HLS (unofficial) | `hlsManifestUrl` from `/live` | `playback_url` from channel API |
| Chat read | IRC-over-WebSocket (official) | `liveChatMessages.list` (5 quota/call) | Pusher WebSocket (unofficial) |
| Chat send | IRC / Helix Send Chat Message (official) | `liveChatMessages.insert` (20 quota) | official `chat` endpoint |
| Rewards / redeem | custom rewards + redeem (unofficial GQL) | — (no viewer equivalent) | — (no viewer equivalent) |

## 3. Features

### 3.1 Dashboard — single pane of glass
- One window, one scroll, a **collapsible section per service** (`Twitch (5 live)`,
  …), each its own responsive tile grid. Section order + collapsed state persist.
- Tiles play native low-bitrate HLS (lowest rendition) for cheap 10+ tile grids.
  Each shows avatar, name, title, category, viewers, uptime.
- Top bar: **Mute all**, live count, filter, Refresh, Settings.
- Tiles only decode while on screen; a collapsed/scrolled-away tile plays nothing.

### 3.2 Auto turn-on when live
- A followed channel that goes live appears in its section automatically, muted.
  (Alerting/raising on go-live: optional, later.)

### 3.3 Mute
- **Mute all** + per-tile unmute on demand (several tiles can play at once).
- Muted tiles are greyed with a mute symbol (v1 look). Unmuted tiles outlined.
- Unmute intent persists across restarts.

### 3.4 Channel window (click a tile)
- Double-click a tile → its own OS window: video left (source quality), chat right.
- Opening it **mutes the whole dashboard**; closing the last one restores the
  dashboard's exact prior mute state.
- With several channel windows open, the most recently focused one has audio;
  each has its own mute button.

### 3.5 Right-hand chat drawer (dashboard)
- Collapsible panel docked right. Single-click a tile to point the drawer's
  chat at that channel.
- Phase 4 adds a **Redemptions** panel here, dockable / poppable-out / draggable
  back into the drawer.

### 3.6 Native chat
- App-rendered: emotes (native; 7TV/BTTV/FFZ optional later), badges, colours.
  Send box when the provider is connected. No rewards/predictions inside chat.
- YouTube chat connects only for the selected/open channel (quota).

### 3.7 Redemptions panel (phase 4, Twitch)
- The channel's custom rewards (title, cost, cooldown, prompt) + your balance.
  Click to redeem; prompts where required. Kick/YouTube: "not supported".

### 3.8 Stream summary (phase 7)
- Local/free: title & category history, uptime, viewer sparkline, chat pulse
  (message rate, top emotes). Optional later: AI summary via the user's own key.

### 3.9 Settings & persistence
- Credentials per provider; connect/disconnect; tokens in Windows Credential
  Manager. Poll interval, exclude lists, start-with-Windows, tray.
- Persisted: section order/collapse, tile order, per-tile mute, drawer/popout
  layout, window bounds.

## 4. Non-functional
- 10+ low-res tiles + 1 channel window smooth on a mid-range PC.
- Egress only to provider domains; no telemetry.
- A broken unofficial endpoint disables only its feature, never the whole app.
- Rotating logs in the app log dir.

## 5. Out of scope
- Watch-time simulation and automatic/invisible point claiming (see decisions).
- Old YouTube-VOD feed tab; Netflix/Disney+/Widevine tab.

## 6. Build phases
1. ✅ Rust/Tauri skeleton, provider trait, Twitch auth + live detection,
   dashboard sections, native HLS tiles, mute/mute-all. (`CHANGES_8`)
2. *(removed — was watcher/auto-claim)*
3. ✅ Channel window + dashboard mute/restore + native Twitch chat + chat
   drawer. (`CHANGES_9`)
4. Redemptions panel (Twitch) + popout / drag panels.
5. YouTube provider (port v1 live detection) + YouTube chat.
6. Kick provider + chat.
7. Stream summary.
8. Optional go-live alerts; installer, tray, start-with-Windows.

## 7. Definition of done (review checklist)
1. `cargo tauri build` produces the installer; `cargo tauri dev` launches clean.
2. No third-party web page, iframe or embed anywhere in the UI.
3. Every in-scope §3 feature wired end-to-end (not stubbed).
4. Opening/closing channel windows restores dashboard mute state exactly.
5. Tokens never written to disk in plaintext; no secrets in the repo.
6. README, SETUP, CLAUDE.md accurate.

## 8. Agent loop
Unchanged from v1 `BUILD_SPEC.md` §7: coding agent → `CHANGES_<n>.md`; review
agent audits against §7 → `REVIEW_LOG.md`; PASS → user testing; the user saying
**"complete project"** → final build + installer handover.
