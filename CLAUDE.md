# CLAUDE.md

Warp (formerly MultiStream) is a **Windows desktop app for watching many live
streams at once** in a single dashboard with a section per service. It is
Tauri 2 (Rust core) + Svelte 5 + hls.js, and video is played by the app itself
through an `hls://` proxy — **no embeds, no iframes, no third-party pages**.
Version 0.3.3; all eight build phases are shipped.

- **The app is `app/`.** The Electron v1 app (`src/` at the repo root,
  `package.json`, `electron-builder.yml`) was deleted when v2 shipped. Do not
  resurrect it from git history or port features back into it.
- Spec: `docs/BUILD_SPEC_V2.md` (approved 2026-10-31). Gap analysis:
  `docs/ALIGNMENT_REVIEW.md`. Design review: `docs/DESIGN_REVIEW.md`.
  Progress logs: `docs/CHANGES_8.md` onwards.

## Commands

```powershell
cd app
npm install
npm run app:dev      # tauri dev: Vite on 127.0.0.1:5173 + the Rust core
npm run check        # svelte-check (UI types)
npm run app:build    # NSIS installer -> src-tauri\target\release\bundle\nsis\
npm run points:diag -- <login> [--claim]   # bonus-chest probe (see CHANGES_17)

cd src-tauri
cargo test           # 21 unit tests, all parsing-heavy code
cargo clippy
```

There is no JS test suite. For Rust changes, `cargo test` + `cargo clippy`; for
UI changes, `npm run check`; for anything that touches playback, chat, windows or
auth, run `npm run app:dev` and exercise it — those paths cannot be verified by
compiling.

## Out of scope — do not build

- No second credential flow for ad-free Twitch playback, and no widening of the
  `webauth.rs` host allowlists (see *Security* below).
- No new third-party pages, webviews or embeds in the UI for any purpose without
  explicit approval, in writing, for that specific case.

## Layout

```
app/
  src/                    Svelte 5 UI — the app's own UI only
    App.svelte            picks the window: dashboard / channel / redeem / user card
    components/           TopBar, Section, Tile, Player, Chat, SidePanel, ChannelView,
                          Redemptions, Summary, UserCard, Settings, Drawer, banners
    lib/                  api.ts (EVERY core call), store.svelte.ts, chatSessions.svelte.ts,
                          types.ts, theme.svelte.ts, prefs.svelte.ts, glide.ts
  src-tauri/src/
    lib.rs                builder: plugins, hls: protocol, setup, invoke_handler
    state.rs              AppState + Snapshot; the one place providers are registered
    commands.rs           the ENTIRE UI -> core surface (keep it narrow)
    providers/            mod.rs = Provider trait; twitch/ (auth, playback, chat,
                          points, webauth, usercard), youtube/ (auth, chat), kick/ (chat)
    hls.rs                hls:// proxy: allowlist, playlist rewrite, low-quality variant
    poller.rs             live detection -> "live:update"
    chat.rs               ref-counted chat connections per channel
    windows.rs            channel / redeem-popout / user-card windows, audio ownership
    settings.rs           settings.json (non-secret)      secrets.rs  Credential Manager
    summary.rs            feedback.rs (pre-filled GitHub   seventv.rs  updater.rs  tray.rs
                          issue links for Settings)
    app_ids.rs            built-in Twitch Client ID      logging.rs  daily log files
  src-tauri/installer-hooks.nsh         NSIS PREUNINSTALL: clears Credential Manager
  src-tauri/capabilities/default.json   window globs + permitted plugin commands
```

One SPA bundle serves four window kinds, chosen by query string: no params =
dashboard; `?channel=provider:login&name=…` = channel window;
`?panel=redeem&channel=…` = redemptions popout; `?panel=user&login=…` = user card.

## Architecture rules

- **The UI never fetches provider hosts directly** (except images) and never sees
  tokens. Everything goes through `commands.rs`; add a command there rather than
  reaching out from the component. `api.ts` mirrors the command list one-for-one.
- **Providers implement `Provider`** (`id`, `name`, `available`, `account`,
  `followed_live`, `resolve_playback`). Adding a service = a module under
  `providers/` + one entry in `AppState::load`'s `providers` vec; the dashboard
  renders one section per provider in that order.
- **Playback** always returns an `hls://` URL from `playback_url` (`hls::proxied`).
  `ALLOWED_HOST_SUFFIXES` in `hls.rs` is the whole egress allowlist for video;
  `q=low` keeps only the lowest-bandwidth video rendition for tiles. Twitch's
  `#EXT-X-TWITCH-PREFETCH` lines are listed as ordinary segments on purpose —
  removing that costs ~4 s of latency.
- **Audio ownership** (`windows.rs`): channel-window labels (`chan-N`) are fixed
  for life; `channel_windows` maps label -> the channel it currently shows and the
  last entry owns the audio (`channel:audio`). While any channel window is open the
  dashboard is muted (`store.effectiveMuted`). Quick switch changes a window's
  channel in place and must keep the core and the UI in agreement (see
  `ChannelView.pick`, which queues clicks so the last one wins).
- **Chat** (`chat.rs`) is ref-counted per `provider:login` and shared by the
  drawer and channel windows; providers emit one normalised `ChatMessage`
  (`chatmsg.rs`) as `chat:<key>`. On the UI side, `ChatSession` is keyed by
  channel and **outlives its component** — never tear it down on unmount or tab
  switch, and keep the chat pane mounted-but-hidden (`hidden`), not unmounted.
- **State**: `store.svelte.ts` is the single UI store (snapshot, mute set, open
  windows, favourites, `playbackEpoch`, `chatPulse`). `store.select()` deliberately
  keeps object identity so re-selecting the same tile doesn't reconnect chat.
- **Polling**: one loop for all providers, `poke` wakes it early (manual refresh,
  login, settings change), failures back off 30 s -> 600 s while keeping the last
  live list. Go-live notifications fire only for `favorites` keys, only on the
  live edge, and never on the first sweep.

## Security and legal constraints (do not regress)

- **No iframes, embeds or third-party pages in the UI, ever** — with exactly one
  approved exception: the `twitch-web-login` window in
  `providers/twitch/webauth.rs`. It hosts Twitch's sign-in/authorize pages, reads
  the httpOnly `auth-token` cookie from the WebView's own cookie store, and also
  carries the OAuth loopback redirect so one sign-in yields both credentials. That
  window matches **none** of the globs in `capabilities/default.json`, so it has
  zero IPC access; navigation is restricted to `*.twitch.tv` plus exactly
  `http://localhost:47822/twitch/callback` and `/twitch/deliver` (the OAuth
  loopback, nothing else); its `on_new_window` allows only Twitch's federated
  sign-in popup (Google / Amazon / Apple / twitch.tv) built on the same WebView2
  environment. Do not add a second such window or widen those hosts for any other
  purpose.
- **Tokens never touch disk in plaintext.** `secrets.rs` stores them in Windows
  Credential Manager as `Warp/twitch`, `Warp/twitch-points`, `Warp/twitch-web`,
  `Warp/youtube`; entries from the old `MultiStream` service are moved across on
  first read. The NSIS pre-uninstall hook (`installer-hooks.nsh`, wired through
  `bundle.windows.nsis.installerHooks`) deletes those entries, because the
  Credential Manager outlives the install folder. Never log a token, never commit one, never add it to
  `settings.json` (`settings.rs` is for non-secret config only). `.gitignore`
  covers `*.key`, `.env`, `node_modules/`, `dist/`, `src-tauri/target/`.
- `settings.json` may carry `twitch_client_id` to point a build at a different
  Twitch app, but the built-in ID (`app_ids.rs`) is the default and is public by
  design (implicit grant, no client secret). The registered redirect URL must stay
  `http://localhost:47822/twitch/callback` — the loopback port is fixed.
- **Unofficial endpoints are an accepted risk, kept isolated**: Twitch web GQL
  playback tokens, the TV-client redemptions session, `webauth.rs`, and Kick's
  v2 API all live inside their provider module and must degrade gracefully.
  Playback token order is web session -> TV session -> anonymous, and every
  fallback is logged at warn. `points.rs` does user-initiated redemptions plus
  the opt-in bonus-chest auto-claim (`auto_claim_bonus`, off by default); watch
  time is never simulated, so a chest only exists if Twitch already offers one —
  and because nothing here reports watch minutes, Twitch rarely does (see
  `docs/CHANGES_17.md`).
- YouTube live detection scrapes the channel `/live` page **on purpose**: it
  costs no API quota. Only chat and subscriptions use the Data API.
- Any new hosted webview or navigation needs its hosts added to a nav guard, not
  to a global allowlist.

## App data, ports, events

- Settings: `%APPDATA%\com.chappy.warp\settings.json` (one-time copy from
  `com.chappy.multistream`; leave that migration in place). Frontend prefs live in
  its `ui` blob; theme, low-latency, chat tint and chatter history live in the
  WebView's localStorage (`warp.theme`, `warp.chatTint`, `warp.lowLatency`,
  `warp.bubbles.collapsed`, `warp.chatters.<key>`) and are synced between windows
  with `storage` events. `close_to_tray` (default on) decides what the dashboard's
  close button does: hide to the tray or quit the app.
- Logs: `%LOCALAPPDATA%\com.chappy.warp\logs\warp.<date>.log`, 7 days, `info` by
  default with `warp_lib=debug` (override with `RUST_LOG`).
- Ports: **47822** Twitch OAuth loopback (fixed, shared with the old Electron app —
  close that before signing in), Vite dev **5173**, Google OAuth loopback is
  ephemeral. Video goes over `http://hls.localhost/p?u=…` on Windows (CSP in
  `tauri.conf.json` allows `hls:` and `http://hls.localhost`).
- Events: `live:update`, `chat:<key>`, `chatters:<key>`, `channels:changed`,
  `channel:audio`, `points:expired`, `update:ready`.

## UI conventions

- Liquid Glass, two layers: solid content (`--inner`: tiles, chat log, cards) and
  floating glass (`--glass`: top bar, drawer, settings sheet, dialogs). Keep text
  off the blurred layer.
- Colour roles are semantic: `--accent` = things you do, `--signal` = sound. Don't
  paint selection in `--signal`.
- Themes come in two lists behind Settings' Dark/Light toggle: dark (Midnight,
  Nebula, Slate, Ember, Reef, Grove, Dusk) and light (Pebble, Daybreak, Frost,
  Meadow, Blossom, Harbor, Graphite).
  The choice is `html[data-theme]`, the selected theme's mode is mirrored on
  `html[data-mode]` for light-only CSS, and a first launch with no saved choice
  follows Windows' `prefers-color-scheme`. Honour `prefers-reduced-motion`,
  `prefers-reduced-transparency` and `prefers-contrast`, which `styles.css`
  already handles.
- Accessibility is part of the design, not a pass at the end: real focus
  management in dialogs, ARIA tab/radiogroup/combobox patterns, keyboard
  alternatives for every pointer action, and status never carried by colour alone
  (chat badges carry a letter).
- Shortcuts: F5 refresh, Ctrl+F filter, Ctrl+B drawer, Ctrl+Shift+M mute all,
  Ctrl+, settings, Esc closes dialogs.

## Releases and the updater

`updater.rs` checks GitHub after launch and every 6 h, downloads and
signature-verifies, then waits for the user's **Restart to update** — it is driven
from Rust, so no WebView capability is involved.

Two channels: **stable** (`releases/latest`) and the opt-in **dev** channel (the
rolling prerelease tagged `dev-build`, `.../releases/download/dev-build/latest.json`). The
choice is `dev_updates` in `settings.json`, surfaced as **Dev versions** in
Settings; every check re-reads it, and switching channels discards a download
from the other one. A `v*` tag publishes a stable draft; a manual workflow
dispatch of `release.yml` replaces the dev prerelease, uploading to a draft and
publishing it afterwards so the assets are attached while the release is still
mutable.

- `.github/workflows/release.yml` (repo root) builds, signs and drafts a release on
  a `v*` tag. It needs repo secrets `TAURI_SIGNING_PRIVATE_KEY` and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and passes
  `--config src-tauri/tauri.release.conf.json` so `createUpdaterArtifacts` is only
  enabled in CI — a local `npm run app:build` must never require the private key.
- The updater is live: `plugins.updater.pubkey` is the minisign key whose private
  half is the `TAURI_SIGNING_PRIVATE_KEY` secret, and `endpoints` points at
  `chappygoblin/Warp`. A stable build only reaches installed copies once its
  draft is published; nothing ever downgrades, so turning Dev versions off keeps
  the installed build and only changes which channel is checked from then on.
- Bump the version in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` **and**
  `package.json`, then tag `v<version>`; the workflow rejects a mismatch. Draft
  releases are invisible to installed copies until published.

## Working style

- Keep `README.md` (root pointer + `app/README.md`), this file and the docs honest
  about what actually works: YouTube and Kick are implemented in the core but are
  deliberately not registered in `AppState::load`'s `providers` vec, so they get
  no dashboard section, no polling and no Settings controls. That stays until the
  Google-OAuth and Kick/Cloudflare questions are settled; bringing one back is a
  tested change, not a CSS edit.
- Don't invent features or file scaffolding the task doesn't need; match the
  surrounding code, comments and comment density.
- Windows is the only supported target (Credential Manager, NSIS, tray). The
  non-Windows `keyring` fallback is an in-memory mock for development only.
- Only commit when asked, and never claim a behaviour works unless you ran it.
