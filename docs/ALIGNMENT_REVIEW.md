# Alignment Review — current MultiStream vs. the project description

Date: 2026-10-31. Compares the as-built Electron app (commit `d58268d` plus
uncommitted CHANGES_5–7 work) against the project description. The rewritten
target spec is in `docs/BUILD_SPEC_V2.md`.

## Verdict

About half the *behaviour* the description asks for already exists: live
detection, mute and mute-all, a focus mode with mute snapshot and restore,
auto-claiming bonus points. The *foundation* does not match, though:

1. **The description asks for Rust.** The app is Electron plus vanilla JS.
2. **The description says "nothing from Twitch, no iframes."** Every tile is a
   Twitch or YouTube embed player in a `<webview>`. Chat is the sites' own
   embed chat. Points come from a hidden full `twitch.tv` page.
3. **The description asks for one dashboard with a section per service.** The
   app has three *tabs* instead: Streamers, YouTube Videos (VODs) and Streaming
   Services (Netflix and similar).

None of these three can be fixed with an incremental change. Each one means
rebuilding the app shell, the player, chat and points, so they are left as
decisions for you.

## Requirement-by-requirement

| # | Description says | Current state | Gap |
|---|---|---|---|
| 1 | Rust-based application | Electron 33 + vanilla JS (~4.7k LOC) | **Rewrite** — major |
| 2 | Twitch, YouTube, Kick, + future services | Twitch + YouTube only; Kick is just a placeholder mention | Add Kick, plus a provider plug-in interface |
| 3 | One dashboard, a section per service | Tabs, with Twitch and YouTube mixed in one "Streamers" grid | Restructure the UI — major |
| 4 | "Simulate watching every stream" | Points come only from channels you have opened as a tile (one hidden page per tile) | Watch simulation in the backend for **every** live followed channel, no tile needed |
| 5 | Auto-turn-on streams when live (keep watch streak) | Live list only. You click to open a tile; nothing opens on its own | Auto-open, plus a per-channel auto-watch toggle |
| 6 | Summary section for the current stream | None | New feature (scope to confirm) |
| 7 | Mute all + unmute any channel on demand | Done (per tile + mute/unmute all) | Keep the behaviour |
| 8 | Chat on dashboard or popout | Per-tile embed-chat toggle inside the tile | Native chat in a collapsible **right drawer**, plus popout |
| 9 | Clicking a tile opens a **new window** | Clicking zooms in place, inside the same window | Change: separate channel window |
| 10 | Opening a channel mutes the dashboard; channel auto-unmutes; mute still available | Done for in-place zoom (snapshot/restore in `zoom.js`) | Carry the logic over to the separate window |
| 11 | Channel window = big video left, chat right | Zoomed tile + embed chat column | Native chat |
| 12 | No iframes / nothing from Twitch; feels like its own app | All playback and chat are site embeds | Native HLS playback + native chat — major |
| 13 | Redemptions **not** in chat; own panel, popout or drag into drawer | Not implemented | New feature |
| 14 | Bonus points auto-claimed, invisible, never seen | Works via a hidden `twitch.tv` page clicking a DOM button (fragile selectors); `+N` badge shown on tiles | Move to the backend, using the API instead of DOM clicks; hide the badge (optional stat in Settings only) |
| — | *(not in description)* YouTube Videos tab: VOD feed, comments, Like, Unsubscribe | Built (CHANGES_6/7, untested, uncommitted) | **Drop or keep?** |
| — | *(not in description)* Streaming Services tab: Netflix/Disney+ via Widevine | Phase 1 placeholder; Phase 3 planned castlabs build | **Drop or keep?** |

## What carries over into the rewrite

These pieces are reusable as *logic*, ported to Rust or the new UI:

- Twitch OAuth loopback flow (port 47822, `src/main/auth/twitch.js`)
- Google OAuth PKCE loopback + refresh handling (`src/main/auth/google.js`)
- YouTube quota-free `/live` HTML detection (`src/main/live/youtube.js`). This
  also yields `hlsManifestUrl`, which the native player needs anyway.
- Poller backoff and in-flight coalescing (`src/main/poller.js`)
- Mute snapshot/restore semantics (`src/renderer/zoom.js`)
- `docs/SETUP.md` credential instructions (Twitch app, Google desktop client)

## Housekeeping found during review

- **CHANGES_5–7 are uncommitted** (15 modified files plus `ytfeed.js`,
  `src/main/media/`, `CLAUDE.md` and three docs are untracked). Commit them before
  any rewrite so nothing is lost, even if those features are dropped.
- Review Pass 3 minor issues (miner crash recovery, stale `+N`, etc.) become
  moot if points move to the backend.
- `multistream.json` stores tokens in plaintext. The rewrite moves them to
  Windows Credential Manager.

## Platform realities you should know about

- **Watch-time simulation, bonus auto-claim and redeeming rewards as a viewer
  have no official Twitch API.** Every tool that does this, the current app
  included, uses Twitch's internal web GraphQL and realtime endpoints. That
  needs a token issued to Twitch's own client, not your developer app. It's
  against Twitch ToS (the same grey area the current app already accepts), and
  it breaks when Twitch changes internals. Legacy PubSub, which older miners
  used, was shut down in 2025.
- **Twitch chat** has an official route (IRC-over-WebSocket or EventSub + Send
  Chat Message), so native chat is fully supported.
- **YouTube chat** costs API quota: `liveChatMessages.streamList` / `.list` = 5
  units per call, `.insert` = 20, against a default 10,000/day. Reading chat
  only for the *selected or open* YouTube stream is fine. Reading every
  YouTube chat all day is not.
- **Kick** has an official OAuth API (live status, sending chat, rewards for
  your own channel). Your **followed channels** list and **reading chat**
  (Pusher WebSocket) use Kick's unofficial v2 API and may break. A Rust crate
  (`kick-api`) already wraps both.
