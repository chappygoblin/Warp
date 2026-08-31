# Build Spec Addendum 1 — tile rendering rework

Supersedes the relevant parts of BUILD_SPEC.md §3.3, §3.4, §3.6. User decisions
from hands-on testing on 2026-08-31.

## Why

- Loading the full `twitch.tv/<channel>` page in every tile shows all of Twitch's
  page chrome — the user does not want that.
- The full-page channel-points injector click-looped on a broad selector
  (stopgap already committed in `d49558d`).

## Decisions

1. **Display = embeds.** Twitch tiles show the **embed player** + (only when
   zoomed) the **embed chat**. No Twitch site chrome.
2. **Points via a hidden miner.** Because the embed player has no channel-points
   UI, run a **separate hidden full-page `twitch.tv/<channel>` webview per
   channel**, off-screen, muted, whose only job is the auto channel-point
   collector. Display tile and miner are different webviews.
3. **Chat shows only when a tile is zoomed** (grid tiles are video-only), plus a
   per-tile chat toggle button; zooming a tile force-enables its chat.

## Required: serve the renderer over http://localhost

`player.twitch.tv` / Twitch chat / YouTube live-chat embeds require a `parent`
(or `embed_domain`) that matches the embedding page's hostname. A `file://`
renderer has no hostname, so:

- Add a tiny main-process HTTP server bound to `127.0.0.1` on a **fixed port**
  (pick one, e.g. `47823`, add to `src/shared/constants.js`), serving
  `src/renderer/`.
- Load the main window with `loadURL('http://localhost:<port>/index.html')`
  instead of `loadFile`.
- Update `will-navigate` hardening in `src/main/index.js` to allow
  `http://localhost:<port>` for the main window (instead of `file://`).
- Update the renderer CSP `<meta>` to allow the embed frames:
  `frame-src https://player.twitch.tv https://www.twitch.tv https://www.youtube.com https://www.youtube-nocookie.com;`
  (keep `script-src 'self'`, add `img-src`/`connect-src` as needed).
- All embed URLs then use `parent=localhost` / `embed_domain=localhost`.

## Twitch tile — display

- **Video webview:** `https://player.twitch.tv/?channel=<chan>&parent=localhost&muted=<0|1>`
  on `persist:twitch`. Fills the tile stage.
- **Chat webview (zoom / toggle only):**
  `https://www.twitch.tv/embed/<chan>/chat?parent=localhost&darkpopout`
  on `persist:twitch` so the logged-in session carries and the user can send
  messages. Right column, ~340px, only in the DOM when chat is shown.
- Remove `zoomChatCss()` and the whole CSS-injection-to-reveal-chat path.

## YouTube tile — display

- **Video webview:** `https://www.youtube-nocookie.com/embed/<videoId>?autoplay=1&mute=<0|1>&enablejsapi=1`.
- **Chat webview (zoom / toggle only):**
  `https://www.youtube.com/live_chat?v=<videoId>&embed_domain=localhost`.

## Hidden points miner (Twitch only)

- Container: a single hidden host element (e.g.
  `position:fixed;left:-10000px;top:0;width:420px;height:320px;` — rendered, not
  `display:none`, so timers/observers keep running).
- One miner webview per **distinct Twitch channel** that (a) has a tile AND
  (b) has channel points enabled (global && per-channel !== false).
- `src = https://www.twitch.tv/<channel>`, `persist:twitch`, `setAudioMuted(true)`.
- On `dom-ready`, inject **only** `pointsScript(true)` (keep the tightened
  selectors + the 8s cooldown from `d49558d`). Do NOT inject `muteScript`.
- `readPointsScript()` polling now targets the miner webview; the `+N` counter and
  balance on the visible tile come from its matching miner.
- Lifecycle: create on tile-add / points-enabled; destroy on tile-remove /
  points-disabled / global toggle off. Dedupe by channel (two tiles same channel
  share one miner — not possible today since tile id is platform+channel, but
  keep the map keyed by channel).
- Respect the existing one-time ToS acknowledgement and all toggles unchanged.

## Mute

- Primary: `webview.setAudioMuted(!!muted)` on the display video webview (reliable
  in Electron regardless of embed origin).
- Keep a trimmed `muteScript` (just `video.muted` / volume) as a fallback via
  `executeJavaScript` on the display webview.
- Miner webviews stay muted always.
- Grey-out + mute-symbol overlay: unchanged (tile-level CSS).

## Zoom

- Zoom in: focused tile fills the window; its chat webview is created/shown in
  the right column; other tiles hidden + muted. No page reload — resize + add
  chat only.
- Zoom out: remove/hide chat webviews, restore the snapshot mute states exactly
  (all/some/none) and focus, per BUILD_SPEC §3.6. State-snapshot logic in
  `zoom.js` is already correct — keep it.
- Verify the focused embed tile does not reload on zoom or focus-switch.

## Keep / don't regress

- The `d49558d` stopgap (tight claim selectors, 8s claim cooldown, link/balance
  guard) and the `did-navigate → rec.ready=false` guard.
- Security posture from BUILD_SPEC §4 / review pass 2. Adding the localhost
  renderer server must not open `nodeIntegration` or widen the preload surface.
- electron-builder must bundle whatever serves the renderer.

## Deliverables

- Implement the above.
- `docs/CHANGES_4.md` — what changed, new constants/ports, assumptions, known
  gaps (esp. any `parent=` edge cases you hit).
- Commit. Then it goes to the review agent.
