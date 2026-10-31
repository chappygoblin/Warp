# CHANGES_12 — v2 Phase 6: Kick provider + chat

Date: 2026-10-31. Spec: `docs/BUILD_SPEC_V2.md` phase 6.

## What was built
- **Kick provider** (`providers/kick/mod.rs`): UNOFFICIAL v2 channel API
  (`kick.com/api/v2/channels/<slug>`). Followed lists need a Kick login we don't
  have, so it uses a **manual slug list** (Settings → Kick). Per slug it reads
  live status, title, category, viewers, thumbnail, avatar, and caches the
  `playback_url` + `chatroom` id. `resolve_playback` returns the Kick HLS master
  (an IVS `*.live-video.net` URL, already in the `hls://` allowlist).
  `account()` reports "N channels" so the section shows once channels are added.
- **Kick chat** (`providers/kick/chat.rs`): read-only over Pusher WebSocket
  (`ws-us2.pusher.com`, Kick's public app key), subscribes
  `chatrooms.<id>.v2`, parses `ChatMessageEvent` into our `ChatMessage` with
  colour, badges, and `[emote:id:name]` → emote fragments. Pusher ping/pong +
  reconnect. Sending needs Kick OAuth (not wired) → the send box stays disabled
  and a one-line notice explains. 2 unit tests.
- Hub dispatches Kick → `Kick::run_chat`. Settings has a Kick channels box;
  `save_settings` carries the slug list (normalised).

## Verified (Linux sandbox)
- `cargo test` 12/12; `cargo clippy` clean; `cargo build` links; `npm run check` 0/0.

## NOT verified — **FLAGGED for follow-up**
- **Cloudflare may block the app's Kick requests.** `kick.com/api/v2` is behind
  Cloudflare bot protection; a plain reqwest (even with a browser UA) can get a
  403/503 where a real browser succeeds. If Kick tiles never go live or chat
  won't connect, this is almost certainly why. Options to try next:
  1. route Kick calls through the in-app/Chrome browser session, or
  2. use a TLS-fingerprint-spoofing client, or
  3. the official Kick API (OAuth) for live status where it suffices.
- Everything else needs the user's PC: add slugs → live tiles → play → chat.
