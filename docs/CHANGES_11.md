# CHANGES_11 — v2 Phase 5: YouTube provider + chat

Date: 2026-10-31. Spec: `docs/BUILD_SPEC_V2.md` phase 5.

## What was built
- **Shared chat types** moved to `src/chatmsg.rs` (`ChatMessage`, `Fragment`),
  reused by every provider's chat source. The chat hub (`chat.rs`) now
  dispatches per provider instead of Twitch-only.
- **Google OAuth** (`providers/youtube/auth.rs`): Authorization Code + PKCE over
  a loopback (ported from v1), `youtube.force-ssl` scope (read + chat send),
  refresh. Token in Credential Manager (`youtube`).
- **YouTube provider** (`providers/youtube/mod.rs`): subscriptions (24h cache),
  **quota-free `/live` HTML detection** (bounded-concurrency sweep, ETag cached,
  exclude list), native playback via `hlsManifestUrl` extracted from the live
  page (played through the existing `hls://` proxy; `googlevideo.com` already
  allow-listed). 2 unit tests for the live-page parser.
- **YouTube chat** (`providers/youtube/chat.rs`): resolves `activeLiveChatId`,
  polls `liveChatMessages` at the API's suggested interval (only while the
  channel is open — quota aware), renders owner/mod/sponsor badges, and sends
  via `liveChatMessages.insert`.
- Settings: Google Client ID + secret fields, Connect/Disconnect YouTube.
  `save_settings` now carries the Google creds.
- State holds typed `youtube`/`kick` Arcs so the hub can reach them.

## Verified (Linux sandbox)
- `cargo test` 10/10; `cargo clippy` clean; `cargo build` links.
- `npm run check` 0/0.

## NOT verified (needs the user's PC + a Google client)
1. Settings → paste Google client → Connect YouTube (browser consent).
2. YouTube section fills with live subscriptions; tiles play.
3. YouTube chat loads for the selected/open channel; sending works.

## Notes
- Live detection is quota-free; chat and the fallbacks use quota. Reading chat
  only for the open channel keeps it well under the 10k/day default.
- Members-only / DRM streams won't expose an `hlsManifestUrl`; those tiles show
  "no live HLS stream".
