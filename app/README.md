# Warp (Rust + Tauri)

_Formerly MultiStream._

A single pane of glass for your live streams: one dashboard with a section per
service (Twitch, YouTube, Kick, …). Video is played natively by the app (hls.js in
its own `<video>`, feeding off a locked-down `hls://` proxy) — no embeds, no
iframes, no third-party pages. Spec: `../docs/BUILD_SPEC_V2.md`.

## Status: v0.3.3 — all eight build phases shipped

| Works now | Notes |
|---|---|
| Twitch sign-in (browser OAuth) | Ships with Warp's own Client ID: one button in Settings |
| Live followed channels, auto-refreshed | Default every 90 s; F5 for now; backoff per provider |
| Twitch section with native low-bitrate video tiles | Tiles only decode while on screen |
| Mute all, unmute any tile on demand, greyed muted tiles | The audible tile glows in the sound colour |
| Channel windows (video + chat) with quick switch | Most recently focused window owns the audio; dashboard mutes |
| Native chat: drawer + per-window | Twitch IRC, YouTube liveChat, Kick (read-only); replies, @mentions, emotes |
| Optional 7TV emotes | Off by default; loads 7TV sets for the channel when enabled |
| Twitch channel-point redemptions | Separately linked viewer session, user-initiated only, 3 s undo |
| Twitch bonus chest | Opt-in auto-claim of chests Twitch offers; Warp reports no watch time, so chests only appear if the account is also watching on twitch.tv. `npm run points:diag` shows why |
| Ad-free on your subs | One-time twitch.tv sign-in window, captured as part of Connect; Twitch only exempts a real web session |
| Twitch user card | Click a name in chat: profile, followers, past streams, schedule grid |
| Stream summary panel | Uptime, viewers, chat/min, top emotes, title/category history, streamer calendar |
| Go-live alerts for favourites | Desktop notification only on the live edge |
| System tray + start with Windows | Closing the window hides to tray by default (Settings → General); quit from the tray icon |
| Themes, low-latency toggle, background update download | Dark and light theme lists behind a Dark/Light toggle: Midnight / Nebula / Slate / Ember / Reef / Grove / Dusk and Pebble / Daybreak / Frost / Meadow / Blossom / Harbor / Graphite; optional dev channel |

New live channels appear in their section automatically, muted. A collapsed
section plays nothing.

**YouTube and Kick** are implemented in the core but are not part of the app
right now: neither is registered as a dashboard section and Settings has no
controls for them, pending a decision and a re-check of Google OAuth setup and
Kick's Cloudflare behaviour. Kick would use a manual channel list (it has no
followed-list API here) and read-only chat.

## One-time setup (Windows)

1. **Rust**: install from <https://rustup.rs> (default MSVC toolchain). If it
   asks for the *Visual Studio C++ Build Tools*, install them with the
   "Desktop development with C++" workload.
2. **Node.js**: 20.19+ or 22.12+ (Vite 8's requirement; v24 works).
3. **WebView2**: already part of Windows 11.

## Run

```powershell
cd C:\Users\chapp\warp\app
npm install
npm run app:dev        # first run compiles the Rust core: a few minutes
```

Then open **Settings** (gear, or Ctrl+,) and click **Connect Twitch** — that one
click opens a single Twitch sign-in window that both authorizes the app and
captures the twitch.tv session used for ad-free viewing on your subs, then links
rewards. Anything that fails stays retryable on its own row.

Close the old Electron app first: both use port 47822 for sign-in.

### Bonus-chest probe

Read-only unless you pass `--claim`, and it never prints a token:

```powershell
npm run points:diag -- <channel-login>           # what Twitch reports right now
npm run points:diag -- <channel-login> --claim   # claim if one is offered
```

(The script is `cd src-tauri && cargo run --bin points-diag --`, so the same thing
from a Cargo shell is `cargo run --bin points-diag -- <channel-login>`.)

It prints the raw `communityPoints` node, the claim id, the balance and a
verdict, so "0 claimed" can be explained in seconds instead of watched for.

## Build an installer

```powershell
npm run app:build      # -> src-tauri\target\release\bundle\nsis\Warp_0.3.3_x64-setup.exe
```

`npm run app:build` deliberately does **not** create updater artifacts, so it
works without the signing key. CI passes `--config src-tauri/tauri.release.conf.json`
to add them; see *Auto-update* below.

## Where things live

- Settings: `%APPDATA%\com.chappy.warp\settings.json` (copied once from
  `com.chappy.multistream` on first run)
- Tokens: Windows Credential Manager, all under *Warp*:
  `twitch` (sign-in), `twitch-points` (rewards/playback session),
  `twitch-web` (ad-free web session), `youtube` (Google tokens). Entries saved by
  MultiStream are moved across on first read. Uninstalling deletes them
  (`src-tauri/installer-hooks.nsh`), so a reinstall starts signed out.
- Logs: `%LOCALAPPDATA%\com.chappy.warp\logs\warp.<date>.log` (7 days kept)
- UI prefs (collapse state, unmuted tiles) live in `settings.json` → `ui`;
  theme, low-latency and chat-bubble choices live in the webview's localStorage.

## Layout

```
app/
  src/                     Svelte 5 UI (the app's own UI only)
    components/            TopBar, Section, Tile, Player, Chat, SidePanel, ChannelView,
                           Redemptions, Summary, UserCard, Settings, Drawer, banners
    lib/                   api.ts (every core call), store.svelte.ts, types.ts,
                           chatSessions.svelte.ts, theme.svelte.ts, prefs.svelte.ts, glide.ts
  src-tauri/src/
    providers/             Provider trait + twitch/ (auth, playback, chat, points, webauth,
                           usercard), youtube/ (auth, chat), kick/ (chat)
    hls.rs                 hls:// proxy: playlist rewrite, low-quality variant, host allowlist
    poller.rs              live-detection loop -> "live:update" events
    chat.rs                shared, ref-counted chat connections per channel
    windows.rs             channel / redemptions / user-card windows + audio ownership
    commands.rs            entire UI -> core API surface
    settings.rs, secrets.rs, state.rs, logging.rs, summary.rs, seventv.rs,
    updater.rs, tray.rs, app_ids.rs
.github/workflows/release.yml    tag -> signed GitHub release + latest.json
```

Checks: `npm run check` (UI types), `cargo test` / `cargo clippy` in `src-tauri`.

## Keyboard shortcuts

F5 refresh live status · Ctrl+F filter · Ctrl+B chat drawer · Ctrl+Shift+M mute
all · Ctrl+, settings · Esc closes dialogs.

## Auto-update

`updater.rs` checks GitHub shortly after launch and every 6 hours, downloads and
signature-verifies a newer release in the background, and only installs when the
user clicks **Restart to update**. It is driven entirely from Rust, so no webview
capability is involved.

There are two channels. **Stable** is `releases/latest`, so GitHub's own rule
skips drafts and pre-releases. **Dev** is opt-in under **Settings → Dev
versions** (`dev_updates` in `settings.json`): it reads
`releases/download/dev-build/latest.json`, the rolling prerelease tagged
`dev-build`, so
turning it on never affects anyone who leaves it off. Switching channels drops
any download from the other channel, and nothing ever downgrades: turning Dev
versions off keeps the installed build and only changes which channel is checked
from then on.

`plugins.updater.pubkey` in `tauri.conf.json` is the minisign public key that
matches the `TAURI_SIGNING_PRIVATE_KEY` secret CI signs with, and `endpoints`
points at `https://github.com/chappygoblin/Warp/releases/latest/download/latest.json`.
To recreate the key, or to point a fork at itself:

1. Generate a signing key once: `npm run tauri -- signer generate -w $HOME/.tauri/warp.key`
   and put the **contents of `warp.key.pub`** into `plugins.updater.pubkey`
   (keep `warp.key` private — `*.key` is gitignored).
2. Point `endpoints` at your repo, e.g.
   `https://github.com/<owner>/<repo>/releases/latest/download/latest.json`.
3. Add repo secrets `TAURI_SIGNING_PRIVATE_KEY` (contents of `warp.key`) and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
4. Bump the version in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and
   `package.json`, tag `v<version>`, push the tag, then **publish** the draft
   release (installed copies only see published releases).
5. To ship a dev build, bump the version and run the Release workflow by hand
   (Actions → Release → Run workflow). It uploads to a draft, then publishes the
   prerelease tagged `dev-build`; opt-in copies pick up its `latest.json` on the
   next check. (The tag is not `dev`: GitHub won't let a tag that belonged to an
   immutable release be reused, and the first `dev` release was published
   immutable. Drafting first keeps the upload valid even if the repo's
   immutable-releases rule is switched back on.)

## Twitch app

Warp ships with its own Twitch Client ID (`src-tauri/src/app_ids.rs`), so people
just click **Connect Twitch**. The Twitch app at dev.twitch.tv must keep
`http://localhost:47822/twitch/callback` as its OAuth Redirect URL. Client IDs are
public; there is no client secret in the app.

`settings.json` can still carry `twitch_client_id` to point a build at a
different Twitch app; when it is empty, the built-in one is used.
