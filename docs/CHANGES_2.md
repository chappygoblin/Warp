# CHANGES_2 — review pass 1 fixes

Addresses all blocking + should-fix items from REVIEW_LOG pass 1, plus the three
cheap nice-to-haves (6, 7, 8). No feature scope changes.

## Blocking

### 1. Zoom chat CSS left behind (`src/renderer/grid.js`)
- `insertCSS()` now stores the returned key on `rec.chatCssHandle`.
- New `clearZoomChat(rec)` calls `webview.removeInsertedCSS(handle)` and is
  invoked in `applyLayout()` for every tile that is **not** the current focus
  (covers zoom-out and focus quick-switch).
- `did-navigate` and `destroyed` reset `rec.chatCssHandle = null` (a full
  navigation drops inserted CSS, so the old handle is stale).
- Added `_chatCssPending` guard so a re-render mid-insert doesn't double-insert.
- Removed the old `chatCssKey` field.

### 2. Pollers had no in-flight guard (`src/main/poller.js`)
- Added `twitchInFlight` / `youtubeInFlight` / `subsInFlight` promise handles.
- `pollTwitchOnce()`, `pollYouTubeOnce()`, `ensureSubs()` are now thin wrappers
  that return the running promise if one exists and otherwise start
  `_pollTwitchOnce()` / `_pollYouTubeOnce()` / `_ensureSubs()` and clear the
  handle in `.finally()`.
- `forcePoll()` now `await`s `Promise.all()` of the (possibly joined) polls
  instead of firing fresh ones; it only resets the backoff when nothing is
  already running.
- `refreshSubscriptions()` waits out any in-flight subs fetch, then forces a
  real refresh via `ensureSubs(true)`.
- Net effect: a manual "↻ Live" / "Refresh subscriptions" mid-sweep joins the
  active sweep instead of launching a second concurrency-6 fan-out at
  youtube.com.

### 3. Failed Google token refresh left a zombie "Connected" state (`poller.js`)
- `validGoogleAccessToken()` wraps `refreshAccessToken()` in try/catch. On
  failure it clears `tokens.google`, emits `auth:changed`, and returns `null`.
- `_pollYouTubeOnce()` bails early if `tokens.google` is gone after
  `ensureSubs`, and skips the sweep if the fallback path can't get a token.
- Renderer: `hydrateAuth()` dispatches `ms:settings-repaint` when the auth
  shape changes, so Settings flips to "Not connected" immediately.

### 4. Twitch revocation → generic error instead of re-auth prompt (`poller.js`)
- `_pollTwitchOnce()` catch now special-cases `e.status === 401`: sets the
  stored token's `expiresAt = 0`, sends `live:twitch { error: 'token-expired' }`
  and `auth:changed`, and returns (no backoff churn).
- `publicAuthState()` now includes `twitch.expired` (computed from `expiresAt`).
- The pre-flight `Date.now() > expiresAt` branch also emits `auth:changed` now.
- Renderer surfacing:
  - `src/renderer/settings.js` — Twitch account row shows
    *"Session expired — click Re-authenticate"* in red when `auth.twitch.expired`.
  - `src/renderer/sidebar.js` — `errLabel()` maps `token-expired` to
    *"Twitch: sign in again (Settings)"* instead of *"Twitch error"*.
  - `src/renderer/renderer.js` — sets a status-bar message on an expired state.

## Should fix

### 5. Channel-points injector could run while global toggle is OFF (`grid.js`)
- `channelPointsEnabled()` now returns **false** while `settings` is still
  `null` (was `true`).
- The `window.api.settings.get()` resolution handler re-runs `injectPoints()`
  for every Twitch tile once the real toggles are known, so a tile that loaded
  before settings arrived gets the injector enabled/disabled correctly.

## Nice-to-have

### 6. Debounced MutationObservers (`src/renderer/webviewScripts.js`)
- `muteScript`: observer callback now `clearTimeout` + `setTimeout(apply, 1000)`.
- `pointsScript`: observer callback now `clearTimeout` + `setTimeout(tryClaim,
  1000)` (still bails immediately if disabled). The 20–40 s claim loop and the
  4 s mute re-apply interval are unchanged.

### 7. Per-video volume restore (`webviewScripts.js` `muteScript`)
- Replaced the single shared `C._vol` scalar with a per-element
  `video.__msPrevVol`, captured when that specific `<video>` is muted from a
  non-zero volume and restored only to that element.

### 8. Tile load-failure handling (`src/renderer/grid.js` + `styles.css`)
- Each tile stage gets a hidden `.tile-error` box with a message + **Retry**
  button.
- `did-fail-load` (ignoring `errorCode === -3` aborts and subframe failures) and
  `crashed` show the box and mark `rec.failed`, `rec.ready = false`.
- Retry hides the box, stops the webview and `loadURL(tileUrl)` (falls back to
  `reload()`).
- `dom-ready` clears the error state.

## Verification
- `node --check` on all changed files: clean.
- Injected-script strings still parse (`new Function(...)` over
  `muteScript`/`pointsScript`/`readPointsScript`): clean.
- `electron .` launches, renderer loads with no console errors piped to the log,
  process stays alive; pollers idle without credentials.
