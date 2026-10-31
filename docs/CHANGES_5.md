# CHANGES_5 — content tabs (Phase 1: infrastructure)

Reorganises the app around three independent content tabs. Phase 1 lands the tab
infrastructure with **Streamers behaving exactly as before**; the YouTube Videos
tab is minimally functional (add-by-URL) and the Streaming Services tab is a
placeholder. Phases 2–3 (Services web tiles + host-allowlist relaxation; castlabs
Widevine runtime) are separate.

## Tabs

`src/shared/layout.js`:
- New `TABS` = `[{id:'streamers',kind:'streamers'}, {id:'ytvideos',kind:'ytvideos'},
  {id:'services',kind:'web'}]` and `DEFAULT_TAB = 'streamers'`.
- `tileId(platform, channel)` → `tileId(tabId, platform, channel)` — ids are now
  `"<tab>:<platform>:<channel>"` so the same channel can live in more than one
  tab. The first segment is the tab id (used by `state.tabOf`).

## Per-tab state (`src/renderer/state.js`)

- Removed the top-level `tiles` / `zoomed` / `focusId` / `zoomSnapshot` /
  `pointsClaimed`. Added `state.activeTab` and `state.tabs[<id>]` where each tab
  is `{ tiles, zoomed, focusId, zoomSnapshot, muteMemory, pointsClaimed }`.
- New exports: `curTab()`, `tabState(id)`, `setActiveTab(id)`.
- Tile helpers (`findTile`, `hasTile`, `addTile`, `removeTile`, `reorderTile`,
  `setTileMuted`, `setPointsClaimed`) operate per tab. Id-taking helpers derive
  the tab from the id prefix; `addTile`/`hasTile` take an explicit `tabId`
  (default `activeTab`).
- **`setActiveTab`** — when `settings.backgroundTabsMuted !== false` (default on):
  the outgoing tab's mute layout is saved to `muteMemory` and every tile in it is
  muted; the incoming tab restores from its `muteMemory` if present. Background
  tabs keep *playing* (the panes stay alive), they are just silenced. Modelled on
  the existing zoom snapshot/restore in `zoom.js`.
- Persistence writes `{ activeTab, tabs:{…} }` to `store.set('layout')`.
  `loadLayout` migrates the pre-tabs flat `{ tiles:[…] }` layout into the
  Streamers tab (re-keying tile ids; dropping the now-dangling flat zoom state).

## New settings (`src/shared/constants.js` `DEFAULT_SETTINGS`)

- `backgroundTabsMuted: true` — mute inactive tabs on switch (with restore).
- `ytAutoplay: true`, `ytStartMuted: false` — YouTube Videos tab tile defaults.

## Rendering (`renderer.js`, `grid.js`, `styles.css`)

- `renderer.js` builds **one `<section class="grid-pane">` per tab**, each with a
  `.pane-toolbar` and a `.grid-tiles` container, plus a `createGrid` instance.
- Panes are all mounted at once. The inactive ones are hidden with
  **`visibility:hidden` (never `display:none`)** so their `<webview>`s keep
  running — same off-screen-but-alive trick as `#ms-miner-host`. `.settings-view`
  is `position:absolute; z-index:5` and covers the (still-alive) panes.
- `createGrid(paneEl, tabId, kind)` (was `createGrid(rootEl)`): reads tiles from
  `state.tabs[tabId]`, toggles its pane's `.pane-active` on
  `view==='home' && activeTab===tabId`, and runs the hidden channel-point miners
  **only for `kind==='streamers'`**.
- `kind==='ytvideos'`: pane toolbar shows an "Add video" form
  (`parseYouTubeId` accepts a bare 11-char id, `youtu.be/…`, `watch?v=…`,
  `/embed|shorts|live/…`); tiles are plain `youtube-nocookie` embeds (autoplay
  honours `ytAutoplay`), no miners, no live sidebar.
- `kind==='web'`: placeholder card only (Phase 2).
- Top bar: content-tab buttons + a Settings button (reusing `.tab`/`.tab.active`).
  "Mute all / Unmute all" and "Zoom out" now scope to the **active tab**.
- Dead field `rec.chatUrlLoaded` removed (was Review-Pass-3 issue #5).

## Zoom (`src/renderer/zoom.js`)

- Operates on `store.curTab()` instead of the removed top-level fields. Zoom is
  now per-tab; snapshot/restore semantics unchanged.

## Sidebar (`src/renderer/sidebar.js`)

- Bound to the Streamers tab (`tileId('streamers', …)`, reads
  `store.tabState('streamers')`). `renderer.js` hides `#sidebar` on the other
  tabs.

## Settings reorg (`src/renderer/settings.js`)

- Sections are now: **General** (background-tab mute, start-on-login, clear
  sessions, factory reset, version/logs), **Streamers tab** (Twitch + Google
  accounts, credentials, polling, channel points, YouTube exclude — everything
  that was there before), **YouTube Videos tab** (shared Google connection +
  autoplay / start-muted defaults), **Streaming Services tab** (Phase 2/3 note +
  ToS caveat).
- **Credentials model:** one Twitch Client ID + one Google OAuth client kept
  globally (no store migration). The credential inputs live once in the Streamers
  section; other sections reference the same connection.
- **Secret masking:** Twitch Client ID, Google Client ID, Google Client Secret
  and the connected-identity strings render masked (`type=password` /
  `••••••••`) with a Show/Hide button. Reveal state is per-session
  (`revealed` Set), toggled in place without a repaint. This is screen-share /
  screenshot protection only — `multistream.json` on disk is still plaintext.

## Main process

- `src/main/store.js`: `layout` default is now `{ activeTab:'streamers', tabs:{} }`
  (the renderer owns and migrates the real shape).
- No IPC / preload changes (`settings:update` already takes an arbitrary patch;
  `store:set 'layout'` is already writable).

## Not done here (later phases)

- Streaming Services web-tab tiles + per-partition host-allowlist relaxation in
  `src/main/index.js` + `persist:services` partition (Phase 2).
- Swap `electron` → `@castlabs/electron-releases` + VMP signing for Widevine DRM
  so Netflix/Disney+/Hulu play (Phase 3).

## Verification

Not boot-tested here — the dev instance was holding port 47823. Static
`node --check` passes on every changed file. Run the Phase 1 checklist in
`docs/RESUME.md` / the plan: Streamers parity, tab-switch auto-mute + its
setting, add-a-YouTube-video, secret masking, and persistence/migration across a
restart.
