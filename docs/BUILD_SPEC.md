# MultiStream — Build Spec

A personal Windows desktop app (Electron) for watching many Twitch + YouTube live
streams at once, with auto channel-point collection, per-tile mute, and a
zoom-in/zoom-out focus mode that remembers layout state.

This document is the single source of truth for the coding agent and the review
agent. Keep it updated as decisions change.

---

## 1. Platform & stack (decided — do not re-litigate without asking)

- **Electron** (latest stable). Main + preload + renderer.
- **Vanilla JS + ES modules** in the renderer. No React/Vue/build step unless a
  concrete need forces it. Small hand-written state module instead.
- **electron-builder** for packaging → NSIS installer **and** portable exe, Win x64.
- **electron-store** for persisted config/state.
- Each stream tile is an Electron **`<webview>`** loading the *real* site
  (`https://www.twitch.tv/<chan>` / `https://www.youtube.com/watch?v=<id>` or
  `/@handle/live`). The lightweight embed players are **not** usable because
  channel points, the interactive "collect" moments, and chat input only exist in
  the full-site DOM.
- Webview sessions use persistent partitions: `persist:twitch`, `persist:youtube`.
  Login cookies live there so chat input and point collection work.
- Node version present: v24. npm v11.

## 2. Credentials (user supplies via Settings screen)

App ships with **no secrets**. Settings screen has fields for:

- Twitch **Client ID** (public app, Implicit grant / OAuth — no client secret).
  Redirect URL to register: `http://localhost:<fixedPort>/twitch/callback`.
- Google **OAuth Client ID** for a "Desktop app" client (+ its client "secret",
  which for desktop clients is not confidential; use **PKCE + loopback**).
  YouTube Data API v3 must be enabled on the Google Cloud project.

Write step-by-step setup instructions in `docs/SETUP.md` (how to create both
apps, which scopes, where to paste). Keep it short and literal.

## 3. Features

### 3.1 Authentication
- **Twitch:** Implicit grant flow. Open Twitch authorize URL in a child
  `BrowserWindow`; intercept redirect to the localhost callback; capture
  `access_token` from the URL fragment. Scopes: `user:read:follows`.
  Store token + expiry in electron-store. Show connected account name.
- **YouTube/Google:** OAuth 2.0 Authorization Code + PKCE, loopback redirect
  (spin a temp `http` server on `127.0.0.1:<ephemeralPort>`). Scope:
  `https://www.googleapis.com/auth/youtube.readonly`. Store refresh token;
  refresh access token as needed.
- Both flows must handle: cancel, timeout, token expiry, re-auth, sign-out
  (clear tokens + optionally clear the webview partition).

### 3.2 Live detection
- **Twitch:** `GET https://api.twitch.tv/helix/streams/followed?user_id=<me>`
  with the user token + Client-Id header. Paginate. Poll every 90s.
  Yields exactly the followed channels currently live (title, game, viewers,
  thumbnail, started_at).
- **YouTube (auto from subscriptions — user's choice):**
  1. `GET /youtube/v3/subscriptions?part=snippet&mine=true&maxResults=50`
     (1 quota unit/page) → full channel list. Cache in electron-store with a
     24h TTL; manual "refresh subscriptions" button.
  2. Live status per channel: **fetch the channel's `/live` page HTML**
     (`https://www.youtube.com/channel/<id>/live` or `/@<handle>/live`) from the
     main process and detect live markers (`"isLive":true`, canonical `watch?v=`
     link, `hlsManifestUrl`). This costs **no API quota**. Stagger requests
     (e.g. 5–8 concurrent, full sweep every 2–3 min), respect a polite delay,
     cache ETag/last result.
  3. Provide an **opt-in** fallback to `search.list?eventType=live` (100 units
     each) for users who prefer it; off by default. Surface remaining quota
     estimate in Settings.
  4. Settings has an **exclude list** so large subscription counts can be pruned.
- Errors/rate-limits must degrade gracefully (keep last known state, show a
  small "stale" indicator, backoff).

### 3.3 Multi-view tiling
- Home view = responsive grid of tiles, one `<webview>` per selected live stream.
- A sidebar/list shows all currently-live followed Twitch + YouTube channels with
  avatar, title, viewer count, platform badge; click to add/remove from the grid.
- Grid auto-layouts by tile count (1, 2, 3–4, 5–6, 7–9, …). Manual
  add/remove/reorder (drag). Persist the active grid set + order.
- Each tile chrome: channel name, platform badge, mute toggle, close button,
  and a "zoom" button.

### 3.4 Auto channel-point collection (Twitch)
- Inject a content script into each Twitch `<webview>`.
- Every ~20–40s (randomised) query for the claimable bonus button
  (current selector family: `button[aria-label*="Claim"]`,
  `.claimable-bonus__icon`, `[data-test-selector="community-points-summary"]`
  claim button) and click it if present and visible.
- Also handle the periodic interactive "collect" / community moments overlay
  when a clickable claim element appears.
- Selectors WILL drift — centralise them in one config object
  (`src/shared/twitchSelectors.js`) with comments, easy to update.
- Per-channel and global on/off toggle. A small counter of points claimed this
  session per channel (best-effort, parsed from DOM).
- This automation is against Twitch's ToS (personal-use grey area). Show a
  one-time acknowledgement notice; keep the feature toggleable and default-on
  per the user's decision.

### 3.5 Mute control
- Per-tile mute toggle **and** a global "mute all" / "unmute all" button.
- Muting a tile = inject/execute in that webview: set every `<video>.muted=true`,
  set volume 0, and (best-effort) click the site's mute control; a Mutation
  Observer re-applies it if the player rebuilds. Unmute reverses it.
- Mute state is part of persisted layout state.

### 3.6 Zoom in / zoom out with state memory
- Click a tile (or its zoom button) → **zoom in**: that tile goes full-window
  (with the site's own chat panel visible — inject CSS to ensure the chat
  sidebar shows), all *other* tiles are muted, focused tile is unmuted.
- Before changing anything, **snapshot** the current state: for every tile
  `{platform, channel, muted}` plus which (if any) tile was focused.
- **Zoom out** (icon button, always visible in zoom mode) → restore the exact
  snapshot: same tiles, same order, same per-tile mute states (all/some/none),
  same focus. No "mute everything" side effects left behind.
- Zoom state must survive within a session; also persist last layout on quit and
  restore on next launch.
- Support a quick zoom-switch: while zoomed, clicking another channel in the
  sidebar zooms to it without losing the original snapshot.

### 3.7 Muted-tile visual treatment
- A muted tile is visibly greyed: CSS `filter: grayscale(1) brightness(.6)` on
  the tile, **plus** a centered mute-symbol overlay (SVG). Non-interactive
  overlay (pointer-events: none) except it must not block the tile's own
  zoom/close buttons.
- Focused/unmuted tile in zoom mode has a clear active outline.

### 3.8 Settings / persistence
- Settings screen: credentials, poll intervals, YouTube exclude list + fallback
  toggle, channel-points global toggle, "start on Windows login" (optional),
  clear-session buttons, data/reset.
- All persisted via electron-store: tokens, subscription cache, active grid,
  per-tile mute, window bounds, last zoom snapshot.

## 4. Non-functional

- Guard against webview leaks: destroy webviews on tile close.
- Reasonable perf with ~6–9 tiles; document expected cost.
- No telemetry, no network calls except Twitch/Google/YouTube.
- Handle offline / DNS failure without crashing.
- Log to a rotating file in `userData/logs` for debugging.
- Security: `contextIsolation: true`, `nodeIntegration: false`, a narrow
  `contextBridge` preload API. `<webview>` allowed but with
  `webviewTag: true` only on the main window; validate `will-navigate`.

## 5. Repo layout

```
multistream/
  package.json
  electron-builder.yml
  .gitignore
  docs/BUILD_SPEC.md        <- this file
  docs/SETUP.md             <- user credential setup steps
  docs/REVIEW_LOG.md        <- review agent appends each pass here
  src/main/                 <- main process: windows, oauth, polling, ipc
  src/preload/              <- contextBridge API
  src/renderer/             <- UI: grid, sidebar, zoom, settings
  src/shared/               <- selectors, constants, layout math
  src/webview/              <- injected content scripts (mute, points, greyout)
  assets/                   <- icons
```

## 6. Definition of done (for the review agent to check each pass)

1. `npm install` clean; `npm start` launches without console errors.
2. Every feature in §3 implemented and wired to UI (not stubbed).
3. Twitch + YouTube auth flows complete end-to-end (assume valid creds pasted).
4. Live lists populate from real API responses.
5. Tiles render real site webviews; mute, grey-out, zoom, restore all work.
6. Channel-point injector present, toggleable, selectors centralised.
7. No secrets committed. `.gitignore` covers `node_modules`, `dist`, store file.
8. `npm run dist` produces an NSIS installer + portable exe (config correct even
   if not run every pass).
9. Code: contextIsolation on, no nodeIntegration in renderer, preload API narrow.
10. README + docs/SETUP.md accurate.

## 7. Agent loop protocol

- **Coding agent** implements against this spec, works in
  `C:\Users\chapp\multistream`, commits with git when a milestone builds, and
  writes a short `docs/CHANGES_<n>.md` summarising what it did + known gaps.
- **Review agent** checks the working tree against §6, runs `npm install` +
  `npm start` sanity where feasible, and appends a dated entry to
  `docs/REVIEW_LOG.md` with either `RESULT: PASS` or `RESULT: CHANGES REQUIRED`
  + a numbered defect list. It does not edit source.
- On CHANGES REQUIRED → orchestrator sends the defect list back to the coding
  agent. Loop.
- On PASS → orchestrator returns to the user for hands-on testing.
- User feedback → back to coding agent with the notes. Loop.
- User says **"complete project"** → final `npm run dist`, verify artifacts,
  hand over installer path.
