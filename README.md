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
- **Tiles** — each is a real `<webview>` of the live site. Chrome bar has mute,
  zoom, close. Drag a tile onto another to reorder. Double-click the video to
  zoom.
- **Mute** — per-tile `M` button, or **Mute all / Unmute all** in the top bar.
  Muted tiles are greyed with a mute-symbol overlay.
- **Zoom** — zoom a tile to fill the window (with the site's chat panel). Every
  other tile is muted and the focused tile unmuted. **Zoom out** restores the
  exact prior layout, mute states and focus. While zoomed, click another
  sidebar channel to jump focus without losing the snapshot. `Esc` zooms out.
- **Channel points** — Twitch tiles auto-click the claim button every 20–40s.
  Global toggle + per-live-channel toggles in Settings. A one-time notice
  explains the ToS grey area on first run.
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
- `<webview>` tags are allowed only on the main window; each attach is forced to
  `nodeIntegration:false`, `contextIsolation:true`, `sandbox:true`, and its
  `src` / navigations / redirects are host-allowlisted to Twitch/YouTube/Google.
- No telemetry. Network calls go only to Twitch, Google and YouTube.
