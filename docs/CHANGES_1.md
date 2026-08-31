# CHANGES_1 — first implementation pass

Implements all 8 feature areas of `BUILD_SPEC.md` §3 on top of the skeleton.

## What was implemented

### Architecture / files
- **Main process** (`src/main/`)
  - `index.js` — window lifecycle, window-bounds persistence, single-instance
    lock, webview/webContents hardening (`will-navigate` / `will-redirect` /
    `will-attach-webview` host allowlist, forced `nodeIntegration:false` +
    `contextIsolation:true` + `sandbox:true` on every webview), per-partition
    permission handlers, renderer console piped to the log file.
  - `logger.js` — rotating file log at `%APPDATA%/multistream/logs/main.log`
    (rotates to `main.1.log` at ~1 MB).
  - `store.js` — `electron-store` v8 wrapper with a full default schema
    (credentials, tokens, settings, cache, layout, windowBounds, misc).
  - `net.js` — `fetch` with timeout, JSON helper, exponential-backoff retry,
    bounded-concurrency `mapPool`, shared browser UA.
  - `auth/twitch.js` — **Implicit grant**. Loopback HTTP server on fixed port
    **47822**, child `BrowserWindow` (partition `persist:twitch`), a callback
    HTML page copies `location.hash` back to the server, then `helix/users`
    resolves the account identity. `validate()` helper for stored tokens.
  - `auth/google.js` — **Auth Code + PKCE (S256)**, ephemeral loopback server on
    `127.0.0.1`, child `BrowserWindow` (partition `persist:youtube`), token
    exchange + `refreshAccessToken()`. Reads the YouTube channel title.
  - `live/twitch.js` — `helix/streams/followed` with pagination, normalised
    output.
  - `live/youtube.js` — subscriptions pull (paginated, cached 24 h), **no-quota
    `/live` HTML detection** (`parseLiveFromHtml`: canonical `watch?v=`,
    `"isLive":true`, `isLiveBroadcast`, `hlsManifestUrl`, live badge),
    staggered sweep with bounded concurrency + polite delay + `If-None-Match`,
    **opt-in `search.list` fallback** (100 units/channel), exclude-list support,
    graceful degrade (keep last state, mark `stale`).
  - `poller.js` — owns both loops, self-scheduling with per-source exponential
    backoff, pushes `live:twitch` / `live:youtube` / `youtube:subs` /
    `auth:changed` to the renderer, auto-refreshes the Google access token.
  - `ipc.js` — every `ipcMain` handler in one file; store get/set is key-prefix
    allowlisted (`layout`/`misc` writable only).
- **Preload** (`src/preload/index.js`) — single `window.api` bridge: `appInfo`,
  `store.{get,set}`, `settings.{get,update,setCredentials}`,
  `auth.{state,twitchLogin,googleLogin,signout}`,
  `live.{snapshot,forcePoll,refreshSubs}`, `session.clear`,
  `app.{openExternal,factoryReset,relaunch}`, and a whitelisted `on(channel,cb)`.
- **Shared** (`src/shared/`) — `constants.js` (CJS, main only),
  `twitchSelectors.js` (**centralised channel-point + mute selectors**, ESM),
  `layout.js` (grid column buckets + `tileId`).
- **Renderer** (`src/renderer/`, vanilla ESM, no build step)
  - `state.js` — hand-written store with microtask-batched pub/sub + debounced
    layout persistence + `loadLayout` (restores tiles, order, per-tile mute,
    focus and zoom mode).
  - `webviewScripts.js` — builders for the injected IIFEs:
    - `muteScript` — forces every `<video>.muted`, drops volume, clicks the
      site mute control (Twitch), keeps a `MutationObserver` + 4 s interval
      re-applying; reversible.
    - `pointsScript` — 20–40 s randomised claim loop over the centralised
      selectors + `MutationObserver` on the points summary root for instant
      claims; idempotent (re-inject just flips `enabled`); tracks
      `claimed` count and parsed `balance`.
    - `readPointsScript`, `zoomChatCss` (forces Twitch/YouTube chat panel
      visible in the focused tile).
  - `grid.js` — webview tile lifecycle (diffed against state, destroyed on
    close), auto grid columns via `layout.js`, per-tile mute (`setAudioMuted`
    + injected script), greyout class + SVG mute overlay, drag-reorder,
    channel-point injection honouring global + per-channel toggles, 12 s poll
    of claimed counters into state, `muteAll` for the toolbar.
  - `sidebar.js` — combined live list (Twitch followed + YouTube subscribed),
    avatar/title/viewers/badge, stale + error flags, click to add/remove tile,
    click-while-zoomed to quick-switch focus, manual refresh.
  - `zoom.js` — snapshot-before-mutate, zoom in (focus unmuted / others muted),
    zoom out (restore exact per-tile mute + focus, no residue), quick
    zoom-switch keeping the original snapshot, `Esc` to exit.
  - `settings.js` — accounts (connect/re-auth/sign-out + optional session
    clear), credentials (+ the exact Twitch redirect URL to register), poll
    intervals, `search.list` fallback toggle with live quota estimate,
    subscription refresh, channel-points global + per-live-channel toggles,
    YouTube exclude list, start-on-login, per-platform session clear, factory
    reset.
  - `renderer.js` — shell markup, tab switching, Mute all / Unmute all / Zoom
    out / Refresh toolbar, wires main→renderer events, seeds live lists from
    cache on launch, one-time channel-points ToS acknowledgement modal.
- **Packaging** — `electron-builder.yml`: Win **x64**, targets **nsis**
  (assisted installer, choose dir, shortcuts) **and** **portable** exe;
  `directories.buildResources: assets`; docs and source maps excluded from the
  package. `npm run dist` / `npm run pack`.
- **Docs** — `docs/SETUP.md` (literal Twitch + Google Cloud setup),
  `README.md` (run/use/build/security), this file.

## Assumptions made
- **Fixed Twitch redirect port = 47822** (`http://localhost:47822/twitch/callback`).
  Documented in SETUP.md and shown in Settings.
- YouTube tiles key on the **video id** (`watch?v=<id>`); a channel going live
  again with a new id is treated as a new tile.
- `/live` HTML detection: a channel counts as live only when the page exposes a
  canonical `watch?v=` link (or an HLS manifest) **and** a strong live marker.
  This can miss a stream in the first few seconds and can false-negative if
  YouTube changes markup — the `search.list` fallback exists for that.
- Default settings: Twitch 90 s, YouTube sweep 150 s, concurrency 6, polite
  delay 350 ms, `search.list` fallback OFF, channel points ON (per the spec's
  "default-on" decision, gated behind the one-time notice).
- Google "client secret" for a Desktop client is treated as non-confidential
  (sent only to Google's token endpoint alongside PKCE), per the spec.
- Sign-out clears tokens + that platform's cache; "also clear session" also
  wipes the webview partition cookies/storage.
- The greyout `filter` is applied to the tile's video stage (not the chrome bar)
  so mute/zoom/close stay fully legible while the overlay + outline still mark
  the tile as muted. Reading this as "on the tile" is a minor interpretation.
- No app icon shipped — `assets/icon.ico` + the commented `win.icon` line are
  the hook to add one; builds use the default Electron icon meanwhile.

## Known gaps / not finished
1. **Not run end-to-end with real credentials.** Auth flows, live polling and
   webview injection are implemented against the documented APIs/DOM but have
   not been exercised with a real Twitch app / Google client in this pass.
   Twitch/YouTube DOM selectors and the YouTube `/live` markers are the most
   likely things to need tuning.
2. **`npm run dist` not executed** this pass (no signing, long download). The
   `electron-builder.yml` is written to spec but unverified against an actual
   build. `assets/` dir is referenced but empty.
3. **Channel-point "balance"** parsed from the DOM is best-effort and currently
   only surfaced as the per-session `+N` claimed counter on the tile; the parsed
   absolute balance is stored on the injected object but not shown.
4. **Drag-reorder** is basic (drop onto a target tile swaps position); no drop
   indicator between tiles, no keyboard reorder.
5. **YouTube handles**: detection always uses `/channel/<id>/live`; the
   `/@handle/live` form is not used (channel id form is universal).
6. **Twitch token refresh**: implicit grant has no refresh token, so expiry
   surfaces as a "token-expired" state + a stale flag and the user clicks
   Re-authenticate. No silent renewal (by design of the flow).
7. **Per-channel channel-point toggles** only list *currently live* Twitch
   channels (that's where the override is useful); there's no global list of all
   ever-seen channels.
8. **Offline first-launch**: live lists seed from cache; if there is no cache and
   the network is down, the sidebar simply shows "nothing live" until a poll
   succeeds.
9. **Perf**: expect ~150–250 MB RAM per active Twitch tile and noticeable CPU
   with 6–9 tiles (full site pages, not embeds — required for points/chat). No
   automatic tile virtualisation; closing tiles frees the webview immediately.
10. `console-message` uses the Electron 33 signature; will need the object-arg
    form if Electron is ever upgraded (spec says don't upgrade the major).
