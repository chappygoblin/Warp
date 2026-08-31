# Review Log

The review agent appends one dated entry per pass. Newest at the bottom.
Format: date, pass number, RESULT: PASS | CHANGES REQUIRED, numbered defects.

---

## 2026-08-30 — Pass 1

RESULT: CHANGES REQUIRED

### Summary

The implementation is substantial and genuinely wired end to end — every §3
feature area exists as real code driving real UI, not stubs. `npm start` boots
clean (electron 33.4.11, `MultiStream starting 0.1.0` logged, window stays up,
no main-process or renderer console errors in `%APPDATA%/multistream/logs/main.log`).
Security posture (§4 / §6.9) is solid: `contextIsolation:true`,
`nodeIntegration:false`, narrow `window.api` preload, webview attach forced to
`sandbox:true`/`contextIsolation:true`, host-allowlisted `will-navigate` /
`will-redirect` / `will-attach-webview`, `setWindowOpenHandler` denies popups and
kicks https to the system browser. `.gitignore` covers `node_modules`, `dist`,
`out`, `*.log`, `logs`, `config.json`, `multistream.json`, `.env`; no secrets in
the tree. `electron-builder.yml` targets NSIS (assisted) + portable, x64, output
`dist/`, bundles `src/**/*` + `package.json` (+ auto prod `node_modules`).

The defects below are correctness/robustness gaps, not missing features. None are
severe, but several are worth one coding round-trip before hands-on testing.

### Blocking (fix this pass)

1. **Zoom-mode chat CSS is never removed on zoom-out — side effect left behind
   (violates §3.6 "no side effects left behind", weakens §6.5 "restore ... work").**
   `src/renderer/grid.js` `ensureZoomChat()` (lines ~226-236) calls
   `rec.webview.insertCSS(css)` when a tile becomes the zoom focus and records
   `rec.chatCssKey = rec.platform`, but nothing ever calls `removeInsertedCSS`.
   After you zoom out (or quick-switch focus to another tile), the previously
   focused tile keeps `zoomChatCss()` applied — `.channel-root__right-column {
   display:flex!important; width:340px!important }` etc. — so back in the grid
   that tile renders with the site chat panel force-shown at a fixed 340px. The
   `rec.chatCssKey === rec.platform` guard also means it is inserted once and
   never refreshed. Fix: keep the `insertCSS` handle and `removeInsertedCSS` it
   in `applyLayout` when the tile is no longer the focus / when leaving zoom.

2. **Pollers have no in-flight guard — `forcePoll` / `refreshSubs` can run a
   second sweep concurrently with the scheduled one (§3.2 "stagger ... respect a
   polite delay", "degrade gracefully / backoff").**
   `src/main/poller.js`: the self-scheduling timer callback is
   `async () => { await pollTwitchOnce(); scheduleTwitch(); }` (lines ~73-77,
   ~143-147). `forcePoll()` (lines ~162-173) and `refreshSubscriptions()`
   (lines ~175-179) call `pollTwitchOnce()` / `pollYouTubeOnce()` directly with
   no check that one is already running. Hitting the sidebar/top-bar "refresh"
   while a sweep is mid-flight launches a second `youtubeLive.sweepLive` — two
   concurrency-6 HTML sweeps hammering youtube.com at once, which is exactly what
   the polite-delay design is meant to avoid and can trip rate-limiting. Add a
   per-source `isPolling` flag (or promise reuse) so force/refresh coalesce with
   the running poll instead of stacking.

### Should fix this pass

3. **Failed Google token refresh leaves a zombie "Connected" state (§3.1 "must
   handle: ... token expiry, re-auth").**
   `src/main/poller.js` `validGoogleAccessToken()` (lines ~20-34): if
   `googleAuth.refreshAccessToken()` throws (revoked/expired refresh token), the
   rejection propagates to `pollYouTubeOnce`'s catch → backoff + stale flag, but
   `tokens.google` is never cleared and no `auth:changed` is emitted. Settings
   keeps showing "Connected — <channel>" while nothing works and the user is
   given no signal to re-authenticate. On a refresh failure that is clearly an
   auth error (400/401 `invalid_grant`), clear `tokens.google` and push
   `auth:changed` so the UI drops to "Not connected".

4. **Twitch token revocation surfaces as a generic error, not a re-auth prompt
   (§3.1).** `src/main/poller.js` `pollTwitchOnce()` (lines ~46-68) only treats
   a token as bad via the time check `Date.now() > tok.expiresAt`. A
   server-side-revoked token still has a future `expiresAt`, so a 401 from
   `helix/streams/followed` falls into the generic catch and the sidebar shows
   "Twitch error" rather than "Re-authenticate". `auth/twitch.js` exports
   `validate()` but nothing ever calls it. Either call `validate()` on
   startup/first failure, or special-case 401 in the catch to emit the
   `token-expired` state.

5. **Channel-points injector can run briefly while the global toggle is OFF
   (§3.4 "per-channel and global on/off toggle", §6.6).**
   `src/renderer/grid.js`: `settings` is populated asynchronously
   (`window.api.settings.get().then(...)`, line ~21) and `channelPointsEnabled()`
   (lines ~219-224) returns `true` when `settings` is still null. If a webview
   `dom-ready` fires before that IPC resolves, `injectPoints` injects
   `pointsScript(true)` and the claim loop starts; there is no re-inject once
   `settings` arrives, so it keeps claiming until a navigation or a settings
   change. Low probability but a real correctness hole for a ToS-grey feature.
   Await the settings load before the first `injectPoints`, or re-inject all
   Twitch tiles once `settings` resolves.

### Nice-to-have / non-blocking

6. Injected `MutationObserver`s are unthrottled. `webviewScripts.js`
   `muteScript` observes `document.documentElement` `{childList,subtree:true}`
   and runs `querySelectorAll('video')` + a mute button scan on every mutation;
   `pointsScript` observes the points root (falls back to `document.body`) and
   runs `tryClaim()` (6+ `querySelector`s) on every mutation. On Twitch's
   constantly-mutating DOM this is a real per-tile CPU cost that compounds at
   6-9 tiles. Debounce both to ~500ms-1s; the existing 4s interval / 20-40s loop
   already provide the backstop. (Perf is disclosed in CHANGES_1 §9, but this
   specific fix is cheap.)

7. `src/renderer/webviewScripts.js` `muteScript` volume restore: `C._vol` is a
   single scalar shared across all `<video>` elements on the page and is only
   captured `if (v.volume>0)`. If mute is applied when volume is already 0, or
   across a player rebuild, unmute can restore volume 0 or the wrong level.
   Minor; `setAudioMuted(false)` still unmutes the element.

8. No `did-fail-load` handling on tile webviews (`grid.js`). Offline/DNS failure
   won't crash the app (§4 satisfied) but the tile just shows Chromium's error
   page with no retry or in-app indication.

9. `src/renderer/settings.js` line ~104 tells the user "Per-channel toggles live
   on each tile's context (grid)", but they are actually rendered in the
   Settings screen itself (`#cp-per`, `paintPerChannel`). README line ~43 says
   Settings. Reconcile the copy.

10. `columnsForCount` in `src/shared/layout.js` maps 3-4 tiles → 2 columns and
    5-9 → 3 columns. Defensible reading of the §3.3 buckets, just noting the
    interpretation (spec lists "3-4, 5-6, 7-9" as distinct bands).

11. Settings screen does not live-update while open: `settings.js` only
    `refresh()`es on view-enter (`!shown` guard) or explicit
    `ms:settings-repaint`. A background Google token refresh (`auth:changed`) or
    a live-list change won't update the "Connected as…" line or the per-channel
    list until you leave and re-enter Settings. The `auth:changed` handler in
    `renderer.js` could also fire `ms:settings-repaint`.

### Disclosed known gaps (CHANGES_1) — accepted for this pass, do not block

- `npm run dist` not executed; `assets/` exists but is empty, no `icon.ico`,
  `win.icon` left commented. `electron-builder.yml` config itself is correct for
  NSIS + portable, so §6.8 is met ("config correct even if not run").
- Not exercised with real Twitch/Google credentials; auth + live + injection
  code reviewed statically and looks correct against the documented APIs/DOM.
- Twitch implicit grant has no refresh token (flow limitation) — expiry ->
  manual re-auth is acceptable; see defect 4 for the revocation-detection gap.
- YouTube `/live` HTML detection fragility and `/@handle/live` not used — the
  `search.list` fallback is the documented mitigation.
- Basic drag-reorder (swap on drop), best-effort DOM-parsed points balance.
- `console-message` uses the Electron 33 positional signature (correct for the
  pinned major; do not upgrade).

---

## 2026-08-30 — Pass 2

RESULT: PASS

Reviewed commit `88f7b15` (diff vs `aa630ef`): 8 files, +293/-30. All eight
targeted fixes from pass 1 (blocking 1-2, should-fix 3-5, nice-to-have 6-8) are
implemented correctly and completely. `node --check` clean on all changed files;
`electron .` boots clean (electron 33.4.11), window stays up 20s, no main or
renderer errors in `main.log`. Quick re-check of §6 items 1-10 and §4 security:
no regressions — the diff touches only poller coalescing, auth-failure surfacing,
zoom-CSS teardown, the points-injector default, observer debouncing, per-video
volume restore, and a new tile load-failure UI. No new IPC channels; preload
surface, webview hardening and navigation validation unchanged.

### Fix verification

1. **Zoom chat CSS teardown (`grid.js`) — CORRECT.** `insertCSS()` key is kept on
   `rec.chatCssHandle`; new `clearZoomChat()` calls `removeInsertedCSS(handle)`
   and is invoked from `applyLayout()` for every non-focus tile, so it fires on
   zoom-out (all tiles become non-focus) and on focus quick-switch (old focus
   becomes non-focus). `did-navigate` and `destroyed` null the handle so a stale
   key is never removed against a reloaded/dead webview; `clearZoomChat` also
   guards `!rec.ready`. `_chatCssPending` prevents a double-insert across a
   mid-insert re-render. Old `chatCssKey` field fully removed (no dangling refs).

2. **Poller in-flight coalescing (`poller.js`) — CORRECT.** `twitchInFlight` /
   `youtubeInFlight` / `subsInFlight` hold the running promise; `pollTwitchOnce`
   / `pollYouTubeOnce` / `ensureSubs` return it if set, else start the real
   `_*` impl and clear the handle in `.finally()`. `forcePoll()` now pushes
   `pollX().then(scheduleX)` into a `Promise.all` — a manual "↻ Live" mid-sweep
   joins the active run instead of starting a second concurrency-6 fan-out;
   backoff is only reset when nothing is already running. `refreshSubscriptions()`
   awaits any in-flight `subsInFlight` first, then `ensureSubs(true)` — and
   because the promise's own `.finally` (registered first) nulls `subsInFlight`
   before the awaiter resumes, the forced refetch genuinely runs. No path starts
   a parallel sweep.

3. **Google refresh failure (`poller.js` + `renderer.js`) — CORRECT.**
   `validGoogleAccessToken()` try/catches `refreshAccessToken()`; on failure it
   clears `tokens.google`, emits `auth:changed`, returns `null`.
   `_pollYouTubeOnce()` re-checks `tokens.google` after `ensureSubs` and bails,
   and skips the sweep if the fallback token fetch returns null.
   `hydrateAuth()` JSON-compares prev vs next auth shape and dispatches
   `ms:settings-repaint` on change, so an open Settings screen flips to
   "Not connected" immediately.

4. **Twitch 401 → re-auth prompt (`poller.js` + settings/sidebar/renderer) —
   CORRECT.** `_pollTwitchOnce()` catch special-cases `e.status === 401`: sets
   the stored token `expiresAt = 0`, sends `live:twitch {error:'token-expired'}`
   + `auth:changed`, returns without backoff churn. `withBackoff` does not retry
   401 (not in its retriable set) so the status propagates intact.
   `publicAuthState().twitch.expired` is derived from `expiresAt`. Surfaced as
   red "Session expired — click Re-authenticate" in Settings, "Twitch: sign in
   again (Settings)" in the sidebar flag (`errLabel`, matches the exact
   `'token-expired'` string), and a status-bar line. `.err` CSS class added.

5. **Points injector default-off + re-inject (`grid.js`) — CORRECT.**
   `channelPointsEnabled()` returns `false` while `settings` is null (was
   `true`). The `settings.get()` resolution handler re-runs `injectPoints()` for
   every Twitch tile. No double-inject: `pointsScript` is idempotent — if
   `window.__ms_points` exists it only updates `.enabled` and returns, so no
   second claim loop or observer is created. Tiles whose `dom-ready` fires after
   settings load inject once with the correct state; earlier tiles get corrected.

6. **Debounced observers (`webviewScripts.js`) — CORRECT (with a caveat, see
   defect 3).** Both `muteScript` and `pointsScript` observer callbacks now
   `clearTimeout` + `setTimeout(fn, 1000)`; the 4 s mute interval and 20-40 s
   claim loop are unchanged backstops.

7. **Per-video volume restore (`webviewScripts.js`) — CORRECT.** Shared
   `C._vol` scalar replaced by per-element `video.__msPrevVol`, captured only
   when that specific element is muted from a non-zero volume and restored only
   to that element. Volume-already-zero case correctly leaves it alone.

8. **Tile load-failure UI (`grid.js` + `styles.css`) — CORRECT.** Hidden
   `.tile-error` box (z-index 4, covers the stage but not the chrome bar, so
   mute/zoom/close stay live) with a Retry button that `stop()`s then
   `loadURL(tileUrl)` (→ `reload()` fallback). `did-fail-load` ignores
   `errorCode === -3` (ABORTED) and `isMainFrame === false` (subframe/ad
   failures); `crashed` handled; `dom-ready` clears `rec.failed` and hides the
   box. Failed tiles set `rec.ready = false` so `applyMute` / `injectPoints` /
   `pollPoints` / zoom-CSS all correctly skip them until recovery.

### Non-blocking observations (new, minor — carry forward, do not gate)

1. `forcePoll()` chains `pollX().then(scheduleX)` while `start()` uses
   `.finally(scheduleX)`. If `_pollTwitchOnce` / `_pollYouTubeOnce` ever reject
   (today they can't — everything after the initial synchronous `store.get` /
   `getSettings` is inside try/catch), `forcePoll`'s `.then` would skip the
   reschedule and silently kill that source's periodic loop. Use `.finally` (or
   `.then(fn, fn)`) consistently to remove the latent footgun.

2. After a *full* webview navigation while a tile is zoomed, `did-navigate`
   nulls `chatCssHandle` but `ensureZoomChat()` only re-runs from
   `applyLayout()`, so the forced-chat CSS isn't re-applied until the next state
   render tick. Self-heals within a second or two in practice (status/live
   updates trigger renders). Cheap fix: call `ensureZoomChat(rec)` from the
   `did-navigate` handler when the tile is the current focus.

3. The debounced points `MutationObserver` uses a pure trailing debounce with no
   max-wait: on a continuously-mutating stream DOM the 1 s timer is perpetually
   reset and the observer-driven `tryClaim()` may never fire, leaving only the
   20-40 s loop (which is the spec-mandated cadence, so this is within §3.4). The
   "instant claim on button appearance" enhancement is now largely inert on
   active streams — consider a leading-edge or capped debounce if snappier
   claims are wanted.

### Pass 1 items intentionally not in scope this pass (still open, non-blocking)

- Nice-to-have 9 (`settings.js` line ~110 still says per-channel toggles "live on
  each tile's context (grid)" — they are in Settings), 10 (grid column buckets),
  and 11 (Settings live-update completeness — partially improved by the new
  `hydrateAuth` → `ms:settings-repaint`, but the per-channel list still only
  refreshes on view re-enter). Coordinator scoped this pass to items 1-8.
- All CHANGES_1 disclosed gaps remain as recorded under Pass 1 (dist not run,
  empty `assets/`, no real-credential run, YouTube `/live` fragility, basic
  drag-reorder). None violate §6.
