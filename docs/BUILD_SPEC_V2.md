# MultiStream v2 — Build Spec (DRAFT, pending user decisions)

A personal Windows desktop app, **written in Rust**, that acts as a single pane
of glass for every stream you follow on Twitch, YouTube, Kick and any service
added later. It "watches" every live channel in the background so watch
streaks and channel points are never missed. It shows the channels you care
about in one dashboard with a section per service. The app renders its own
video and chat: no embeds, no iframes, nothing that looks like Twitch.

Supersedes `docs/BUILD_SPEC.md` + `BUILD_SPEC_ADDENDUM_1.md` once approved.
Gap analysis versus the current Electron build: `docs/ALIGNMENT_REVIEW.md`.
Items marked **[DECISION]** are waiting on the user.

---

## 1. Stack

- **Rust core, Tauri v2 shell [DECISION].** All networking, auth, polling,
  watch simulation, point claiming, chat connections and HLS proxying run in
  Rust (`tokio`). The UI is the app's *own* HTML/CSS rendered by WebView2. No
  third-party page is ever loaded, so there are no iframes and no site chrome.
  - Alternative: fully native Rust GUI (`egui` or `iced` + `libmpv` per tile).
    It's "purer" Rust, but needs much more work for drag/drop drawers,
    rich chat with emotes and multi-window.
- UI layer: Svelte 5 + TypeScript (needed for the drawer, drag-and-drop and
  multi-window state; vanilla JS got unwieldy in v1).
- Crates (indicative): `tauri 2`, `tokio`, `reqwest`, `tokio-tungstenite`,
  `serde`, `keyring` (tokens in Windows Credential Manager), `rusqlite`
  (settings, layout, chat cache, stats), `tracing` + rolling file logs,
  `kick-api`.
- Packaging: Tauri bundler → NSIS installer (+ portable exe), Windows x64.

## 2. Provider model

Each service implements one Rust trait, so adding a service later means adding
one module and one dashboard section:

```rust
trait Provider {
    fn id(&self) -> ProviderId;                       // twitch | youtube | kick | …
    async fn followed_live(&self) -> Vec<LiveStream>; // live detection
    async fn resolve_playback(&self, ch) -> HlsSource; // native playback URL
    async fn chat(&self, ch) -> ChatStream;           // read
    async fn send_chat(&self, ch, msg);               // write
    async fn rewards(&self, ch) -> Vec<Reward>;       // optional
    async fn redeem(&self, ch, reward, input);        // optional
    async fn watch_tick(&self, ch);                   // optional: watch-time credit
    async fn claim_bonus(&self, ch) -> Option<u32>;   // optional: auto-claim
}
```

| Capability | Twitch | YouTube | Kick |
|---|---|---|---|
| Auth | Helix OAuth (your app) + Twitch web-client token for GQL (device-code flow) | Google OAuth PKCE (reuse v1) | Kick OAuth 2.1 PKCE + optional session token |
| Followed / live | Helix `streams/followed` (official) | Subscriptions + quota-free `/live` HTML check (reuse v1) | Unofficial v2 followed list, **or** a manual channel list [DECISION] |
| Playback | GQL PlaybackAccessToken → usher HLS (unofficial) | `hlsManifestUrl` from `/live` page | `playback_url` from channel API |
| Chat read | IRC WebSocket / EventSub (official) | `liveChatMessages.streamList` (5 quota/call) | Pusher WebSocket (unofficial) |
| Chat send | IRC / Helix Send Chat Message (official) | `liveChatMessages.insert` (20 quota) | Official `chat` endpoint |
| Watch simulation | minute-watched events (unofficial) | — | — |
| Bonus auto-claim | GQL claim (unofficial) | — | — |
| Viewer redemptions | GQL redeem (unofficial) | — (no equivalent) | — (no viewer redeem API) |

## 3. Features

### 3.1 Background watcher ("simulate watching every stream")
- For every live followed **Twitch** channel (minus an exclude list), the Rust
  backend sends watch-time events at the cadence Twitch's web player uses.
  This happens whether or not the channel has a tile open, so watch streaks and
  passive points accrue for all of them.
- Twitch only credits a limited number of channels at once (historically 2). The
  watcher rotates or prioritises channels by user rank (Settings), with streak
  channels first.
- Shown in the UI as a single unobtrusive "watching N" status, nothing more.

### 3.2 Auto-claim bonus points (invisible)
- The backend detects the claimable bonus for every watched channel and claims
  it immediately, with no UI, no badge and no notification.
- A hidden stats page in Settings shows points claimed per channel per day,
  for debugging only.
- Global kill-switch in Settings. A one-time ToS acknowledgement is shown at
  first setup only.

### 3.3 Auto-turn-on when live
- When a followed channel goes live it appears in its service's section
  automatically, **muted**, and the watcher picks it up.
- Per-channel options: *auto-show tile* (default on), *auto-watch* (default
  on), *notify* (default off).
- When a channel ends, its tile fades to an "offline" card, then is removed
  after a grace period.

### 3.4 Dashboard: single pane of glass
- One window, one vertical scroll, **a collapsible section per service**:
  `Twitch (5 live)`, `YouTube (2 live)`, `Kick (1 live)`, and so on. Each section
  has its own responsive tile grid. Section order and collapsed state persist.
- Tiles play native low-bitrate HLS (lowest/360p rendition) to keep 10+ tiles
  cheap. Each shows channel avatar, name, title, category, viewer count and
  uptime.
- Top bar: **Mute all**, the watcher status, search/filter and Settings.
- Per tile: click the speaker to unmute or mute that one channel on demand
  (others are unaffected). Muted tiles are greyed with a mute symbol (v1
  behaviour kept).
- Selecting a tile (single click on its info bar) points the chat drawer at it.

### 3.5 Right-hand drawer (collapsible)
- Docked on the right of the dashboard, collapsible to an edge strip.
- Hosts **panels**: *Chat* (native, for the selected channel) and
  *Redemptions* (for the selected channel). Panels can be:
  - stacked or tabbed inside the drawer,
  - **popped out** into their own small always-on-top window,
  - **dragged back** into the drawer from a popout.
- Panel layout persists.

### 3.6 Channel window (click a tile)
- Clicking the tile's video opens a **new OS window** for that channel:
  main video on the left at source quality, **chat on the right**, redemptions
  dockable alongside chat (same panel system as the drawer).
- On open: snapshot the dashboard's mute state → **mute the entire
  dashboard** → **unmute the channel window**.
- The channel window keeps its own mute button and volume.
- On close: restore the dashboard's exact prior mute state (v1 `zoom.js`
  semantics). With several channel windows open, the most recently focused one
  has audio and the others are muted [DECISION: or all play?].

### 3.7 Native chat
- Rendered by the app: emotes (platform native; optional 7TV/BTTV/FFZ toggle),
  badges, colours, replies, mentions highlighted, deleted messages hidden.
- Send box with emote picker. No points UI, rewards or predictions inside chat.
- YouTube chat connects only while that channel is selected or open, to
  protect API quota. The quota estimate is shown in Settings.

### 3.8 Redemptions panel
- Shows the channel's custom rewards (title, cost, icon, cooldown, whether it
  needs text) and your current balance.
- Click to redeem. A text prompt appears where the reward needs one. Shows
  success or cooldown feedback.
- Twitch only at launch. Kick and YouTube show "not supported" (neither offers
  viewer redemption).

### 3.9 Stream summary [DECISION on scope]
- Proposed v1, local and free: a panel in the channel window showing title,
  category, uptime, title/category change history, a viewer-count sparkline and
  a "chat pulse" (message rate, top emotes, trending words over the last 5 min).
- Proposed v2, optional: AI summary of the last N minutes of chat ("what's
  happening right now") using your own Anthropic API key, refreshed on demand.

### 3.10 Settings & persistence
- Credentials per provider, connect/disconnect, tokens in Windows Credential
  Manager (not plaintext).
- Poll intervals, exclude lists, watcher priority list, auto-show/auto-watch
  per channel, start-with-Windows, start minimised to tray (watcher keeps
  running in tray).
- Persisted: section order/collapse, tile order, per-tile mute, drawer and
  popout layout, window bounds.

## 4. Non-functional
- 10 or more low-res tiles plus 1 channel window without stutter on a mid-range PC.
  Tiles off-screen (collapsed section or scrolled away) pause decoding but
  stay "watched" by the backend.
- Network egress goes only to the provider domains. No telemetry.
- Graceful degradation: a broken unofficial endpoint disables only that
  feature (with a status dot in Settings), never the whole app.
- Rotating logs in `%APPDATA%\multistream\logs`.

## 5. Out of scope (proposed) [DECISION]
- YouTube VOD feed / comments / like / unsubscribe (v1 "YouTube Videos" tab).
- Netflix / Disney+ / Widevine "Streaming Services" tab.

## 6. Build phases
1. Rust/Tauri skeleton, provider trait, Twitch auth + live detection, dashboard
   sections, native HLS tiles, mute/mute-all.
2. Background watcher + invisible bonus auto-claim + auto-turn-on.
3. Channel window + mute snapshot/restore + native Twitch chat + drawer.
4. Redemptions panel + popout/drag panels.
5. YouTube provider (port v1 logic) + YouTube chat.
6. Kick provider + chat.
7. Stream summary.
8. Installer, tray, start-with-Windows.

## 7. Definition of done (review agent checklist)
1. `cargo tauri build` produces the installer; `cargo tauri dev` launches clean.
2. No third-party web page, iframe or embed anywhere in the UI.
3. Every §3 feature wired up end-to-end (not stubbed).
4. Bonus claims and watch-time run with zero UI interaction.
5. Opening/closing channel windows restores dashboard mute state exactly.
6. Tokens never written to disk in plaintext; no secrets in the repo.
7. README, SETUP and CLAUDE.md accurate.

## 8. Agent loop
Unchanged from v1 (`BUILD_SPEC.md` §7): coding agent → `CHANGES_<n>.md`;
review agent audits against §7 above → `REVIEW_LOG.md`; PASS → user testing;
"complete project" → final build and installer handover.
