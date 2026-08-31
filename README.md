# MultiStream

A personal Windows desktop app (Electron) for watching many Twitch + YouTube
live streams at once, with auto channel-point collection, per-tile mute, and a
zoom-in/zoom-out focus mode that remembers layout state.

Full spec: [`docs/BUILD_SPEC.md`](docs/BUILD_SPEC.md).
Credential setup: [`docs/SETUP.md`](docs/SETUP.md).

## Requirements

- Windows 10/11 x64
- Node.js v24, npm v11 (for development / building only)

## Run from source

```powershell
npm install
npm start
```

On first launch, open **Settings** and:

1. Paste your **Twitch Client ID** and **Google OAuth Client ID + secret**
   (see `docs/SETUP.md` for how to create these free developer apps).
2. Click **Save credentials**, then **Connect Twitch** and **Connect Google**.
3. Return to **Grid**. The left sidebar lists every followed/subscribed channel
   that is live. Click a row (or its `+`) to open it as a tile.

## Using it

- **Sidebar** — live Twitch (followed) + YouTube (subscribed) channels. Click to
  add/remove a tile. `↻` forces a poll.
- **Tiles** — each shows a clean **embed player** (`player.twitch.tv` /
  `youtube-nocookie` embed), no site chrome. Chrome bar has chat toggle, mute,
  zoom, close. Drag a tile onto another to reorder. Double-click the video to
  zoom.
- **Chat** — grid tiles are video-only; use the per-tile **Chat** button to show
  the embed chat column, or zoom the tile (zoom force-enables its chat).
- **Mute** — per-tile **Mute** button, or **Mute all / Unmute all** in the top
  bar. Muted tiles are greyed with a mute-symbol overlay.
- **Zoom** — zoom a tile to fill the window with its chat column. Every other
  tile is muted and the focused tile unmuted. **Zoom out** restores the exact
  prior layout, mute states and focus. While zoomed, click another sidebar
  channel to jump focus without losing the snapshot. `Esc` zooms out.
- **Channel points** — because the embed player has no points UI, each Twitch
  channel with a tile runs a **hidden off-screen `twitch.tv` webview** whose
  only job is to click the claim button (every 20–40s, 8s cooldown). Global
  toggle + per-live-channel toggles in Settings. A one-time notice explains the
  ToS grey area on first run. The `+N` on a tile is that channel's session
  claim count.
- **Persistence** — active grid + order, per-tile mute, last zoom snapshot,
  window bounds, tokens and caches all persist via `electron-store`
  (`%APPDATA%\multistream\multistream.json`).

## Build installers

```powershell
npm run dist
```

Produces in `dist/`:

- `MultiStream-<version>-x64.exe` — NSIS installer
- `MultiStream-<version>-portable.exe` — portable single-exe

`npm run pack` makes an unpacked `dist/win-unpacked/` for quick local testing.

To use a custom app icon, drop `assets/icon.ico` and uncomment the `win.icon`
line in `electron-builder.yml`.

## Logs

Rotating log at `%APPDATA%\multistream\logs\main.log` (path also shown in
Settings → System).

## Security model

- `contextIsolation: true`, `nodeIntegration: false` in the renderer.
- Preload exposes only a narrow `window.api` bridge (see `src/preload/index.js`).
- The renderer is served by an in-process static HTTP server bound to
  `127.0.0.1:47823` (serves `src/renderer/` only, no dynamic execution, path
  traversal blocked). The main window loads `http://localhost:47823/index.html`
  so the Twitch / YouTube embeds have a real `parent=localhost` /
  `embed_domain=localhost`. Main-window navigation is locked to that origin.
- `<webview>` tags are allowed only on the main window; each attach is forced to
  `nodeIntegration:false`, `contextIsolation:true`, `sandbox:true`, and its
  `src` / navigations / redirects are host-allowlisted to Twitch/YouTube/Google.
- CSP `frame-src` is restricted to the four embed hosts.
- No telemetry. Network calls go only to Twitch, Google and YouTube.
