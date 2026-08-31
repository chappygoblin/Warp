# CHANGES_4 — tile rendering rework (BUILD_SPEC_ADDENDUM_1)

Implements the addendum: clean embeds for display, hidden per-channel points
miners, chat only on zoom / toggle, renderer served over `http://localhost`.

## New constants / ports

`src/shared/constants.js`:
- `RENDERER_PORT = 47823` — fixed port for the in-process renderer HTTP server.
- `RENDERER_ORIGIN = "http://localhost:47823"`.

Ports in use now: **47822** (Twitch OAuth loopback, unchanged), **47823**
(renderer server), plus an ephemeral port for the Google OAuth loopback.

## Renderer served over HTTP

- New `src/main/rendererServer.js` — ~70-line static file server: `http` +
  `fs`, no dependency. Binds `127.0.0.1:47823`, serves `src/renderer/` only,
  `GET`/`HEAD` only, `decodeURIComponent` + `path.normalize` + `startsWith(ROOT
  + sep)` traversal guard, `Cache-Control: no-store`, `X-Content-Type-Options:
  nosniff`. Reads fine from inside `app.asar`.
- `src/main/index.js`:
  - `app.whenReady` is now `async`; `await rendererServer.start()` before
    `createWindow()`. If the port can't bind, the app logs and quits (rather
    than showing a blank window).
  - `mainWindow.loadURL('http://localhost:47823/index.html')` replaces
    `loadFile(...)`.
  - `hardenWebContents` `will-navigate` for the main window now allows only
    `RENDERER_ORIGIN` (was `file://`).
  - `window-all-closed` also calls `rendererServer.stop()`.
- `src/renderer/index.html` CSP: `frame-src` / `child-src` tightened from
  `https:` to exactly `https://player.twitch.tv https://www.twitch.tv
  https://www.youtube.com https://www.youtube-nocookie.com`. `script-src 'self'`
  unchanged; `img-src`/`connect-src` unchanged.
- **No** change to `nodeIntegration`, `contextIsolation`, `sandbox`, or the
  preload surface. Webview hardening (`will-attach-webview` forcing
  `nodeIntegration:false` / `contextIsolation:true` / `sandbox:true`, host
  allowlist on `src` / `will-navigate` / `will-redirect`) is unchanged; all new
  embed hosts were already in `ALLOWED_WEBVIEW_HOSTS`.

## Display tiles = clean embeds (`src/renderer/grid.js`, rewritten)

- The renderer page origin is now `http://localhost:47823`, so the renderer
  derives `PARENT = window.location.hostname` (`"localhost"`) and
  `REFERRER = window.location.origin + "/"` with no IPC / preload change.
- URL builders:
  - Twitch video: `https://player.twitch.tv/?channel=<chan>&parent=localhost&muted=<0|1>`
  - Twitch chat: `https://www.twitch.tv/embed/<chan>/chat?parent=localhost&darkpopout`
  - YouTube video: `https://www.youtube-nocookie.com/embed/<videoId>?autoplay=1&mute=<0|1>&enablejsapi=1&origin=http://localhost:47823`
  - YouTube chat: `https://www.youtube.com/live_chat?v=<videoId>&embed_domain=localhost`
- Every display webview (video + chat) gets `httpreferrer="http://localhost:47823/"`
  so the very first request carries a `localhost` `Referer` for the embeds'
  `parent=` / `embed_domain=` validation (the webview guest is top-level, so
  there is no ancestor frame to validate against — the referrer is the
  mechanism).
- Tile DOM is now `chrome / body[ stage(video webview + overlay + error) +
  chat ]`.
- **Chat**: grid tiles are video-only. Chat webview is created **and appended**
  only when `rec.userChatOpen` (new per-tile **Chat** button) OR the tile is the
  zoomed focus; when neither, the chat webview is `.remove()`d (not just
  CSS-hidden) so it is "only in the DOM when shown". Toggling chat / zooming
  never touches the video webview → **no video reload on zoom or focus-switch**.
- **Mute**: primary is `webview.setAudioMuted(!!muted)` on the video webview;
  trimmed `muteScript` (just `video.muted` / volume + debounced observer, no
  site-DOM button clicking) runs as a fallback via `executeJavaScript`. URL
  `&muted=` is initial-state only, never re-set at runtime.
- Grey-out + centered mute-symbol overlay + focus outline: unchanged tile-level
  CSS.
- `did-navigate → rec.ready = false` guard: preserved. `did-fail-load` /
  `crashed` error box + Retry: preserved (Retry now reloads `videoUrl(t)` with
  the referrer).

## Hidden points miner (Twitch only)

- New off-screen host `#ms-miner-host`
  (`position:fixed;left:-10000px;width:420px;height:320px;opacity:0`) appended to
  `document.body` once — rendered, not `display:none`, so page timers/observers
  keep running.
- `minersByChannel` map, **keyed by channel**. `syncMiners(state)` runs on every
  render (before the view early-return, so it also runs on the Settings view):
  desired set = distinct Twitch channels that have a tile **and**
  `channelPointsEnabled(channel)` (global on && per-channel `!== false`). Creates
  miners for new channels, `.remove()`s miners no longer wanted.
- Each miner: `src = https://www.twitch.tv/<channel>`, `persist:twitch`; on
  `dom-ready` → `setAudioMuted(true)` and inject **only** `pointsScript(true)`
  (the `d49558d` stopgap — tight selectors, 8s claim cooldown, link/balance
  guard — is untouched). No `muteScript`, no chat.
- `pollPoints()` (12s) now reads `readPointsScript()` from the matching **miner**
  and writes `store.setPointsClaimed(tileId, claimed)`; the visible tile's `+N`
  comes from its channel's miner.
- Lifecycle triggers: tile add/remove (via render), settings `.then` on load,
  and `ms:settings-changed` (global / per-channel toggle, and the ToS-notice
  opt-out) all call `syncMiners`. Points globally off ⇒ zero miners.
- The one-time ToS acknowledgement and all toggles are unchanged.

## Zoom

- `zoom.js` snapshot/restore logic unchanged. Zoom in/out/switch only toggle
  `.is-hidden` / `.is-focus` classes and add/remove the focused tile's chat
  webview; `applyMute` uses `setAudioMuted` — no reload anywhere.

## Removed

- `zoomChatCss()` and the whole insert-CSS-to-reveal-site-chat path
  (`ensureZoomChat` / `clearZoomChat` / `chatCssHandle`).
- The Twitch mute-button-clicking block from `muteScript` (the `platform` arg is
  gone; grid calls `muteScript(muted)`).
- Per-display-tile `pointsScript` injection (moved to miners).

## Docs

- `README.md` "Using it" + "Security model" updated (embeds, chat toggle, hidden
  miners, localhost renderer server, CSP).

## `parent=` / embed edge cases hit

1. **`localhost` vs `127.0.0.1` / `::1`.** The server binds `127.0.0.1` (per the
   addendum) but the window loads `http://localhost:47823`. On Windows
   `localhost` can resolve to `::1` first; Chromium retries `127.0.0.1` after the
   IPv6 attempt fails, so it works. A machine whose `localhost` is `::1`-only
   with no fallback would fail to load the renderer — would need a dual-stack
   bind. Not observed here.
2. **Referrer, not ancestor.** Because each embed is the webview's own top-level
   `src` (no parent frame), `parent=` / `embed_domain=` are validated against the
   `Referer`, supplied via the `httpreferrer` attribute. `http://localhost` →
   `https://…` is a protocol *upgrade*, so the referrer origin is not stripped;
   `strict-origin-when-cross-origin` trims it to the origin, which still carries
   the `localhost` host the embeds check.
3. **Twitch needs `parent` present syntactically** even with no ancestor to
   check — always sent as `&parent=localhost`.
4. **YouTube `live_chat` `embed_domain=localhost`** is validated against the
   referrer host. Works with the localhost referrer in practice; if YouTube ever
   requires a public registered domain the chat pane could show "unavailable"
   while the player keeps working. Known risk.
5. **YouTube nocookie + `enablejsapi=1`** — added `&origin=http://localhost:47823`
   because the IFrame API expects an `origin`; harmless if ignored.
6. Twitch `&muted=` and YouTube `&mute=` are initial-state only; runtime muting
   is `setAudioMuted`, so mute changes and zoom never reload the video.

## Known gaps

- Embeds were **not** visually confirmed to render in this environment (no GUI
  inspection). URLs, referrer, CSP and host allowlist are per the addendum; the
  app launches clean, the renderer server serves, auth + polling work over the
  new `http://localhost` origin.
- Miner webviews load the full `twitch.tv` page off-screen — same per-page cost
  as the old approach, but now at most one per distinct channel and only while
  points are enabled.
- `pointsScript` still parses an absolute `balance` in the miner that is stored
  but not surfaced in the UI (unchanged).
- Per-channel points toggles in Settings still list only currently-live Twitch
  channels (unchanged).
