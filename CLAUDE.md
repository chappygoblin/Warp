# CLAUDE.md

> **v2 is the active codebase: `app/` (Rust + Tauri v2 + Svelte 5).** Spec:
> `docs/BUILD_SPEC_V2.md` (approved 2026-10-31); gap analysis: `docs/ALIGNMENT_REVIEW.md`;
> latest progress: `docs/CHANGES_10.md` (phases 1, 3, 4 done; phase 2 removed). Everything below the
> "Legacy Electron build" heading describes `src/` — kept only as a reference
> for porting logic (Google OAuth, YouTube /live detection, mute snapshot/restore
> in `src/renderer/zoom.js`). Do not add features to the Electron build.
>
> **Out of scope (do not build):** background watch-time simulation and
> automatic/invisible point claiming were removed from the project on 2026-10-31
> (see BUILD_SPEC_V2 "Decisions locked"). Do not reintroduce them in any form.
>
> **v2 quick reference**
> - Run: `cd app; npm install; npm run app:dev`. Installer: `npm run app:build`.
> - Checks: `npm run check` (svelte-check), `cd src-tauri; cargo test; cargo clippy`.
> - Core layout: `src-tauri/src/providers/` (Provider trait; twitch/ youtube kick),
>   `hls.rs` (hls:// proxy — all video traffic, host allowlist), `poller.rs`,
>   `commands.rs` (the ENTIRE UI->core surface; keep narrow), `secrets.rs`
>   (Windows Credential Manager), `settings.rs` (settings.json; `ui` = frontend prefs blob),
>   `chat.rs` (IRC-WS chat hub; providers/twitch/chat.rs parses), `windows.rs` (channel + redeem-popout windows), `providers/twitch/points.rs` (redemptions: device-code session, rewards list, user-click redeem ONLY).
> - Rules: no iframes / embeds / third-party pages in the UI, ever — **except**
>   the one narrow, explicitly approved case in `providers/twitch/webauth.rs`
>   (`login_via_window`): a throwaway `twitch-web-login` window that loads only
>   `twitch.tv/login`, is absent from every pattern in `capabilities/default.json`
>   (so it has zero IPC access), is nav-restricted to `*.twitch.tv`, and closes
>   itself the moment it captures the `auth-token` cookie (httpOnly, so the
>   browser engine's own cookie store is the only way to read it — confirmed
>   2026-11-10 that no OAuth/device-code flow can substitute; see that file's
>   module doc). That window also allows ONE further carve-out: Twitch's
>   federated sign-in (Google/Amazon/Apple) opens a `window.open()` popup,
>   which `on_new_window` permits only toward those 3 hosts (+ twitch.tv),
>   sharing the login window's WebView2 environment — without this, federated
>   login just hangs with its buttons greyed out (confirmed 2026-11-10). Do
>   not add a second such window, or widen either host allowlist, for a
>   different purpose without the same explicit approval. The UI otherwise never fetches provider
>   hosts directly except images; video goes through hls://. Tokens never in
>   plaintext. Twitch loopback port 47822 is fixed.
> - Unofficial Twitch endpoints (web GQL, client id kimne78…) are an accepted
>   risk; keep them isolated in `providers/twitch/` and behind a kill-switch.

## Legacy Electron build (`src/`)

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

MultiStream — a personal Windows Electron desktop app for watching many Twitch +
YouTube live streams at once, with automatic Twitch channel-point collection,
per-tile mute, and a zoom/focus mode that snapshots and restores layout + mute
state. Vanilla JS, no UI framework. Full requirements: `docs/BUILD_SPEC.md` +
`docs/BUILD_SPEC_ADDENDUM_1.md`. Credential setup: `docs/SETUP.md`.
`docs/RESUME.md` tracks session-to-session status (may lag the code).

## Commands

```powershell
npm install            # then re-run node node_modules\electron\install.js if the electron binary didn't download
npm start              # launch the app (electron .) — opens a GUI
npm run pack           # unpacked build -> dist/win-unpacked/ (fast local test)
npm run dist           # NSIS installer + portable exe -> dist/ (win x64)
```

There is **no test suite, linter, or build step** — `src/` runs as-is. Verification
is: static read-through, a short `npm start` boot, and hands-on user testing.

### Environment gotchas

- Node v24, npm v11.
- **git is not on PATH.** Prepend it in every shell: `$env:Path += ";C:\Program Files\Git\cmd"`.
- npm has a script-approval policy; after any `npm install` the Electron binary
  often fails to download — re-run `node node_modules\electron\install.js`.
- Electron binary: `node_modules\electron\dist\electron.exe`.
- Persisted app data (tokens, layout, caches, settings, window bounds):
  `%APPDATA%\multistream\multistream.json` via `electron-store`.
- Rotating log: `%APPDATA%\multistream\logs\main.log` (also shown in Settings → System).
- The user must supply their own Twitch Client ID and Google OAuth desktop
  client (ID + secret) at runtime via Settings; none are bundled.

## Architecture

Three processes/contexts, strict boundary between them:

- **`src/main/`** — Node/Electron main process. Owns windows, OAuth loopback
  servers, live-detection polling, `electron-store`, and the renderer HTTP server.
- **`src/preload/index.js`** — the *entire* renderer API surface. Exposes only
  `window.api` (store get/set, settings, auth, live snapshot/poll, session
  clear, app actions) plus a whitelisted `on(channel, cb)` for four main→renderer
  push events (`live:twitch`, `live:youtube`, `youtube:subs`, `auth:changed`).
  Keep this narrow — it's the audit boundary.
- **`src/renderer/`** — vanilla ESM UI. Entry `renderer.js` builds the shell and
  wires modules: `state.js` (central store + pub/sub), `grid.js` (one instance
  per content tab), `sidebar.js` (live channel list, Streamers tab only),
  `settings.js`, `zoom.js` (per-tab focus snapshot/restore), `webviewScripts.js`
  (injected guest scripts).
- **`src/shared/`** — dependency-free. `constants.js` is CommonJS (`require`d by
  main only — the renderer never imports it; it gets config via
  `window.api.settings`). `layout.js` / `twitchSelectors.js` are ESM, imported by
  the renderer over HTTP. `layout.js` also defines `TABS` and `tileId(tabId,
  platform, channel)`.

### Content tabs

The UI is three independent grids (`layout.TABS`): `streamers` (live channels +
miners), `ytvideos` (a channel-grouped list + focused single-video view —
`src/renderer/ytfeed.js`, NOT a `createGrid` instance — backed by
`src/main/media/youtube.js` + `poller` passthroughs + `window.api.youtube.*`;
list rows come from the grouped `cache.youtubeFeed`, the video view fetches
`videoDetails`/`comments` on open, Like/Unsubscribe need
`auth.google.canWrite` which requires the `youtube.force-ssl` scope; `youtubeSeen`
store key drives the "new" dots), `services` (`kind: 'web'` mini-browser tiles —
placeholder in Phase 1). State lives at
`state.tabs[<id>]` = `{ tiles, zoomed, focusId, zoomSnapshot, muteMemory,
pointsClaimed }` with `state.activeTab`; use `store.curTab()` / `store.tabState(id)`.
Tile ids are `"<tab>:<platform>:<channel>"` — id-taking helpers derive the tab
from the prefix. `renderer.js` mounts **all three panes at once**; inactive ones
are hidden with `visibility:hidden` (NEVER `display:none` — that reloads their
webviews), so background tabs keep playing. `store.setActiveTab()` mutes the
tab you leave and restores it from `muteMemory` on return, gated by the
`backgroundTabsMuted` setting. `loadLayout()` migrates the pre-tabs flat
`layout` into the Streamers tab. Phases 2–3 (real Services web tiles +
per-partition host-allowlist relaxation; castlabs `@castlabs/electron-releases`
Widevine build) are not done — see `docs/CHANGES_5.md` / `docs/RESUME.md`.

### The renderer is served over HTTP, not file://

`src/main/rendererServer.js` runs an in-process static server on
`http://localhost:47823` (`127.0.0.1`, GET/HEAD only, no dynamic execution,
path-traversal + null-byte blocked). Web root is `src/` but only the `renderer/`
and `shared/` subtrees are served; index is `/renderer/index.html`. This exists
so the page has a real hostname (`localhost`) that the Twitch/YouTube **embed
players and chat widgets validate `parent=` / `embed_domain=` against**. Main-window
navigation is locked to this origin.

### Tiles vs. miners — two separate webviews per Twitch channel

- **Display tile** = a clean chrome-free embed: `player.twitch.tv/?channel=…&parent=localhost`
  or `youtube-nocookie.com/embed/<id>`. Chat is a *separate* webview
  (`twitch.tv/embed/<c>/chat`, `youtube.com/live_chat`) added to the DOM only
  when the tile is zoom-focused or its per-tile Chat toggle is on.
- **Channel-point miner** = a hidden off-screen full-page `twitch.tv/<channel>`
  webview (host `#ms-miner-host`), one per distinct channel with points enabled,
  muted, injecting only the points-claim script (`src/shared/twitchSelectors.js`
  selectors; 8s claim cooldown). This is the ToS grey area; a one-time ack modal
  gates it. The `+N` badge on a tile is that channel's session claim count.
- **Never re-`appendChild` a DOM node containing a `<webview>`** — moving it
  reloads the guest. `grid.js` appends each tile once on creation and expresses
  visual order via CSS `order`, not DOM position.
- Mute = `webview.setAudioMuted()` primary, with a trimmed injected-script fallback.

### Live detection

`src/main/poller.js` owns two independent loops (Twitch followed-live, YouTube
subscribed-live) with backoff and in-flight coalescing (a manual force-poll joins
the running sweep). Detection logic is in `src/main/live/twitch.js` and
`src/main/live/youtube.js`; `src/main/net.js` is the shared HTTP helper. YouTube
"is live" is HTML detection of the channel `/live` page, with an opt-in search-API
fallback that costs quota.

### Auth

`src/main/auth/twitch.js` and `src/main/auth/google.js` run OAuth via localhost
loopback. **Twitch uses fixed port 47822** (`TWITCH_REDIRECT_URI` must match the
registered Twitch app redirect URL exactly); Google uses an ephemeral port.
Sessions are partitioned (`persist:twitch`, `persist:youtube`). A dead/revoked
Google refresh token drops the session rather than looping.

### IPC

All `ipcMain` handlers live in `src/main/ipc.js` (single file so the preload
surface is auditable). `store:get`/`store:set` from the renderer are restricted
to allowlisted top-level keys (`READABLE` / `WRITABLE` sets) — the renderer
cannot touch `tokens`, `credentials`, etc.

## Security model (don't regress)

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` in renderer
  and every attached `<webview>`.
- `will-attach-webview` strips `preload` and forces the hardened prefs; webview
  `src`, navigations, and redirects are host-allowlisted to
  `ALLOWED_WEBVIEW_HOSTS` (Twitch / YouTube / Google only).
- `<webview>` tags allowed only on the main window. External links open via
  `shell.openExternal`; window-open is denied.
- CSP `frame-src` restricted to the four embed hosts. No telemetry; network egress
  is Twitch, Google, YouTube only.

## Ports (all significant)

- **47822** — Twitch OAuth loopback (fixed; must match Twitch app redirect URL).
- **47823** — renderer HTTP server (fixed; `RENDERER_PORT` in `src/shared/constants.js`).
- ephemeral — Google OAuth loopback.

## Working style for this repo

`docs/RESUME.md` describes an orchestrated coding-agent / review-agent loop with
`docs/CHANGES_<n>.md` and `docs/REVIEW_LOG.md` artifacts. The review agent audits
against `BUILD_SPEC.md` §6 + the addendum and never edits source. Small obvious
bug fixes during live testing are committed directly; larger changes go through
the loop. The user saying the exact words **"complete project"** is the trigger to
run `npm run dist` and hand over the installer.
