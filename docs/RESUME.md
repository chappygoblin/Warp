# MultiStream — Session Resume

Last updated: 2026-09-01. Read this to pick the project back up in a new session.

---

## v2 (Rust + Tauri) — CURRENT

Rebuild in Rust + Tauri v2 per `docs/BUILD_SPEC_V2.md`. UI = Svelte 5. All in `app/`.

**Scope note:** the old "phase 2" (background watch-time simulation + invisible
auto-claim) was REMOVED on 2026-10-31 and must not be rebuilt (BUILD_SPEC_V2
"Decisions locked").

### All phases built (compile/clippy/test/build green on Linux). NONE run on Windows yet.
- P1 Twitch auth + live + native HLS tiles + mute all (`CHANGES_8`)
- P3 channel windows + native chat + chat drawer + dashboard mute/restore (`CHANGES_9`)
- P4 manual Twitch redemptions (device-code link, panel, popout) (`CHANGES_10`)
- P5 YouTube (Google OAuth, quota-free /live, HLS, liveChat) (`CHANGES_11`)
- P6 Kick (manual slug list, v2 API, Pusher chat read) (`CHANGES_12`)
- P7 stream summary (viewer sparkline, chat pulse, change log) (`CHANGES_13`)
- P8 go-live alerts (★ favorites) + tray + start-with-Windows (`CHANGES_14`)
- Liquid Glass UI overhaul via the apple-design skill (`CHANGES_15`, `DESIGN_REVIEW.md`)

### TEST TOMORROW (needs the user — all sign-ins need YOUR passwords)
Run: `cd app; npm install; npm run app:dev` (first Rust build = a few min).
1. Twitch: Settings → paste Client ID → Connect Twitch → section fills → tiles play.
2. Mute all / per-tile unmute; unmuted + collapsed survive restart.
3. Double-click a tile → channel window (video + chat); dashboard mutes, restores on close; multi-window audio follows focus.
4. Chat streams (emotes/badges); sending works once connected.
5. Redemptions: Settings → link (device code) → Redeem tab lists rewards + balance → click redeems; popout works.
6. YouTube: paste Google desktop client → Connect → live subs appear → tiles play → chat.
7. Kick: Settings → add slugs → live tiles → play → chat.
8. Summary (Info tab): uptime, viewer sparkline, chat pulse.
9. ★ a channel → when it goes live, a Windows notification; tray close/show/quit; autostart toggle.
10. Look: Liquid Glass on bars/drawer/panels only; light + dark (switch Windows theme); check contrast of glass bars over a BRIGHT stream.

### FLAGS (known risks to revisit)
- **Kick / Cloudflare:** `kick.com/api/v2` may 403 the app (bot protection). If
  Kick never goes live or chat won't connect, that's it — see `CHANGES_12` for
  options (route via a browser session / TLS-spoof client / official API).
- **Twitch redemptions + playback use unofficial GQL** (accepted risk): the
  persisted-query hash / integrity flow can break on Twitch changes; isolated in
  `providers/twitch/{playback,points}.rs`.
- **YouTube chat uses quota**; it connects only for the open channel.
- **Design blind spots** (no running UI seen): real-pixel contrast, glass over
  bright video, light mode — see `DESIGN_REVIEW.md`.
- Could NOT do live functional testing autonomously: every provider needs an
  interactive sign-in with the user's own credentials.

Everything below is the legacy Electron history.

---

## Newest work: content tabs (CHANGES_5, Phase 1 — infrastructure)

The app is being reorganised around three independent content tabs, each its own
grid: **Streamers** (today's live-channel grid), **YouTube Videos** (arbitrary
videos by URL), **Streaming Services** (Netflix / Disney+ / Kick mini-browser
tiles). See `docs/CHANGES_5.md` and the plan for detail.

- **YouTube Videos tab = channel-grouped list + focused video view (CHANGES_7,
  done, not user-tested):** supersedes the CHANGES_6 card grid.
  `src/renderer/ytfeed.js` (rewritten) renders a scrollable `.yt-chan` channel
  list (avatar/name/newest-date/"new" dot) that expands to 10 `.yt-vid` rows +
  an Unsubscribe button; Trending/Search are flat `.yt-vid` lists. Clicking a
  row opens `.yt-video` (own `<webview>` player + collapsible description +
  collapsible comments + **Like**), `← Back` to the list. No multi-tile grid for
  this tab (renderer.js skips `createGrid` for `kind==='ytvideos'`).
  - **OAuth scope bumped to `youtube.force-ssl`** (`src/shared/constants.js`);
    `tokens.google.scope` stored; `publicAuthState().google.canWrite` gates
    Like/Unsubscribe. Existing readonly tokens → re-auth needed (Settings hint).
  - Main: `src/main/media/youtube.js` `fetchSubUploads` now returns
    `{fetchedAt, channels:{[id]:{title,avatar,newestAt,videos[]}}}` (grouped,
    ~1 unit/channel, no `videos.list` hydration) + new `videoDetails` /
    `comments` / `rate` / `unsubscribe`. `poller` passthroughs
    `videoDetails|videoComments|rateVideo|unsubscribeChannel`. IPC
    `youtube:videoDetails|comments|rate|unsubscribe|seen|seenAdd`. Store:
    `cache.youtubeFeed={fetchedAt,channels:{}}`, new `youtubeSeen:[]` (FIFO 4000,
    drives "new" dots). Settings: `youtubeFeedPerChannel` default 10, removed
    `youtubeFeedMax`.
- **Phase 1 (done, not yet user-tested):** tab bar + one live `grid-pane` per
  tab; per-tab state (`state.tabs[id]`, `state.activeTab`) in
  `src/renderer/state.js`; per-tab zoom (`zoom.js` → `store.curTab()`);
  background-tab auto-mute with `muteMemory` restore, gated by the new
  `backgroundTabsMuted` setting (default on); inactive panes hidden with
  `visibility:hidden`, **never `display:none`**, so background streams keep
  playing (muted); Settings reorganised into General + one section per tab;
  credential fields + connected-identity masked with a Show/Hide toggle
  (`revealed` Set in `settings.js`) — cosmetic only, `multistream.json` stays
  plaintext. `tileId()` now takes a leading `tabId`; ids are `"<tab>:<plat>:<ch>"`.
  Old flat `layout` is migrated into the Streamers tab by `loadLayout`.
  YouTube Videos tab = minimal add-by-URL; Streaming Services tab = placeholder.
- **Phase 2 (TODO):** real Streaming Services web tiles — full-page `<webview>`
  mini-browsers, `persist:services` partition, per-partition relaxation of the
  `hostAllowed()` / `will-attach-webview` allowlist in `src/main/index.js`
  (Twitch/YouTube partitions stay locked).
- **Phase 3 (TODO):** swap `electron` → `@castlabs/electron-releases` (+ VMP
  signing via castlabs EVS) so Widevine DRM works and Netflix/Disney+/Hulu play.
  Update `electron-builder.yml`, `docs/SETUP.md`, security-model docs. ToS-grey.

Decisions locked with the user: credentials stay **global per provider** (one
Twitch app, one Google client), surfaced per tab; Services tab **will** use the
castlabs Widevine build.

---

## What this is

A personal Windows desktop app (Electron) at `C:\Users\chapp\multistream` for
watching many Twitch + YouTube live streams at once. Full requirements in
`docs/BUILD_SPEC.md`; the tile-rendering rework in
`docs/BUILD_SPEC_ADDENDUM_1.md`.

Feature list (all 8 implemented, being hardened through testing):
1. Auth into Twitch AND YouTube/Google.
2. Show which followed/subscribed streamers are live.
3. Watch multiple streams at once (tile grid).
4. Automatic Twitch channel-point collection.
5. Mute any channel or all with one click.
6. Click a tile to zoom in (chat on the right, other tiles muted); zoom out
   restores the previous mute layout.
7. Zoom-out remembers the prior config (all / some / none muted).
8. Muted tiles greyed out + mute-symbol overlay.

## How the work is structured (the agent loop)

The user wants this built by an orchestrated loop, NOT ad hoc:
- **Coding agent** implements against the spec, commits, writes `docs/CHANGES_<n>.md`.
- **Review agent** audits against `docs/BUILD_SPEC.md` §6 + addendum, writes
  `docs/REVIEW_LOG.md` (PASS / CHANGES REQUIRED + numbered defects), never edits source.
- CHANGES REQUIRED -> defects back to coding agent. Loop.
- PASS -> back to the user for hands-on testing.
- User feedback -> back to coding agent. Loop.
- User says the exact words **"complete project"** -> final `npm run dist`,
  hand over the installer.
- Autonomy: run code/review iterations without checking in until review says testable.

Agent IDs used this session (resume with SendMessage if still alive, else spawn
fresh `general-purpose` agents pointed at the docs):
- Coding agent: `aa8821630ae80409e`
- Review agent: `abbe505380cf8b27d`

During live user testing the orchestrator has also been applying small, obvious
bug fixes directly (committing them) rather than round-tripping the coding agent,
to keep the user unblocked. Larger changes still go through the loop.

## Architecture (as-built)

- Electron (v33.4.11 pinned), vanilla JS ESM renderer, `electron-store`,
  `electron-builder` (NSIS installer + portable exe, win x64). No framework.
- **Renderer is served over HTTP** from a main-process static server
  (`src/main/rendererServer.js`) on `http://localhost:47823`, web root = `src/`,
  only `renderer/` and `shared/` subtrees served. This gives the page a real
  hostname (`localhost`) so Twitch/YouTube embeds accept `parent=localhost` /
  `embed_domain=localhost`. Main window `loadURL`s `/renderer/index.html`.
- **Display tiles = clean embeds**: `player.twitch.tv/?channel=...&parent=localhost`
  and `youtube-nocookie.com/embed/<id>`. No site chrome.
- **Chat** webview (`twitch.tv/embed/<c>/chat`, `youtube.com/live_chat`) is added
  to the DOM only when the tile is zoom-focused or its per-tile Chat toggle is on;
  removed otherwise.
- **Channel points** run in hidden off-screen full-page `twitch.tv/<channel>`
  webviews (`#ms-miner-host`), one per distinct channel with points enabled,
  muted, injecting only `pointsScript`. Display tile and miner are separate.
- Mute = `webview.setAudioMuted()` primary + trimmed `muteScript` fallback.
- Zoom state snapshot/restore logic lives in `src/renderer/zoom.js` (unchanged,
  reviewed correct).
- Security: `contextIsolation:true`, `nodeIntegration:false`, narrow `window.api`
  preload bridge, webview attach forced sandboxed + host-allowlisted, main-window
  navigation locked to the localhost origin.

### Ports
- 47822 — Twitch OAuth loopback (fixed; must match the Twitch app redirect URL).
- 47823 — renderer HTTP server (fixed, in `src/shared/constants.js`).
- ephemeral — Google OAuth loopback.

## Repo layout

```
src/main/        main process: windows, oauth (auth/twitch.js, auth/google.js),
                 poller.js, ipc.js, store.js, rendererServer.js, logger.js
src/preload/     contextBridge API (window.api)
src/renderer/    state.js, grid.js, sidebar.js, settings.js, zoom.js,
                 webviewScripts.js, index.html, styles.css
src/shared/      constants.js, layout.js, twitchSelectors.js
docs/            BUILD_SPEC.md, BUILD_SPEC_ADDENDUM_1.md, SETUP.md,
                 REVIEW_LOG.md, CHANGES_1..4.md, RESUME.md (this file)
```

## Environment / gotchas

- Node v24, npm v11. **git** installed at `C:\Program Files\Git\cmd` (NOT on
  default PATH — prepend it in each shell: `$env:Path += ";C:\Program Files\Git\cmd"`).
- npm has a script-approval policy: after any `npm install`, re-run
  `node node_modules\electron\install.js` or the Electron binary won't download.
- Electron binary: `node_modules\electron\dist\electron.exe`.
- Running `npm start` opens a GUI; agents can only verify statically + short boot.
- User must create their own Twitch app Client ID + Google OAuth desktop client
  (`docs/SETUP.md`). electron-store data lives at
  `%APPDATA%\multistream\multistream.json`.

## How to run

```
$env:Path += ";C:\Program Files\Git\cmd"   # if you need git
cd C:\Users\chapp\multistream
npm start          # launch
npm run dist       # build NSIS installer + portable exe into dist/ (not run yet)
```

First launch: Settings -> Credentials -> paste Twitch Client ID + Google Client
ID/secret -> the Connect buttons auto-save -> Connect Twitch / Connect Google ->
Refresh subscriptions -> Grid, click sidebar channels to open tiles.

## Status

Reviews: Pass 1 CHANGES REQUIRED -> fixed -> Pass 2 PASS -> tile rework ->
Pass 3 PASS. Then live user testing surfaced the bugs below.

### Fixed during testing (committed)
- `aff18b4` TDZ ReferenceError in `auth/twitch.js` (Twitch login was 100% broken).
- `295dfb7` Connect buttons now auto-save typed credentials first.
- `d49558d` Channel-points injector click-loop (broad selector hit the always-present
  points button; menu open -> observer -> click -> loop). Tightened selectors in
  `src/shared/twitchSelectors.js`, added 8s claim cooldown + link/balance guard.
- `0707b94` Black screen — renderer server web root was `src/renderer/` but modules
  import `../shared/*.js`; now serves `src/` (renderer/ + shared/ only).
- `15f57e7` Embeds reloaded on every interaction/poll — `render()` re-`appendChild`'d
  every tile each state change; moving a node containing a `<webview>` reloads the
  guest. Now: append once on creation, visual order via CSS `order`.

### Verified working by the user
- Twitch OAuth (signed in as `chappy_goblin`), Twitch followed-live poll.
- App UI renders.

### NOT yet confirmed by the user (test next)
- Do the Twitch/YouTube embeds actually render, or do they show a
  parent/referrer error? (`parent=localhost` path; fallbacks available.)
- YouTube/Google OAuth end to end + subscription pull + `/live` HTML detection.
- Zoom in/out + chat column + typing in chat.
- Mute / Mute all / Unmute all, grey-out + overlay.
- Channel-point `+N` counter from the hidden miner on a live points-enabled channel.
- Drag-reorder.

### Known minor issues still open (from Review Pass 3, non-blocking, not yet sent back)
1. `rendererServer.js` had a `%00` null-byte edge case — a null-byte guard was
   added in `0707b94`; re-confirm.
2. Main window hooks `will-navigate` but not `will-redirect` (parity only).
3. `grid.js`: `pointsClaimed[tileId]` not cleared when a miner is removed (tile
   `+N` freezes while tooltip flips to "off").
4. `grid.js`: `createMiner()` has no `did-fail-load` / `crashed` recovery — a
   failed miner stays dead, silently stopping points for that channel.
5. `grid.js`: `rec.chatUrlLoaded` written, never read (dead field).
6. Carried from Pass 2: `poller.js` `forcePoll` uses `.then(scheduleX)` while
   `start()` uses `.finally(scheduleX)` — make consistent. `pointsScript`
   observer debounce has no max-wait (largely inert on very active streams).
7. `npm run dist` never run; `assets/` empty, no custom app icon.
8. YouTube `live_chat?embed_domain=localhost` may be rejected by YouTube (chat
   "unavailable" while the player still works) — watch for this in testing.

## Next actions

1. User restarts `npm start` after `15f57e7` and runs the "test next" list above.
2. Feed results back; orchestrator batches them (plus the open minor issues) into
   the next coding-agent round, then Review Pass 4.
3. Loop until the user is satisfied and says **"complete project"** -> then run
   `npm run dist`, verify `dist/` artifacts, hand over the installer path.
