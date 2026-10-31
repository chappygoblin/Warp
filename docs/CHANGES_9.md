# CHANGES_9 — v2 Phase 3: channel windows, native chat, chat drawer

Date: 2026-10-31. Spec: `docs/BUILD_SPEC_V2.md` §3.4–3.6, phase 3.

> Note: the planned phase 2 (background watch-time simulation + invisible
> point auto-claim) was **removed from the project** at the user's spec review
> — see the "Decisions locked" section of `BUILD_SPEC_V2.md`. We went straight
> from phase 1 to phase 3.

## What was built

### Native Twitch chat (no embed)
- `providers/twitch/chat.rs`: IRC-message parser (tags → normalised
  `ChatMessage`), with inline **emote fragments** (ranges from the `emotes`
  tag, code-point indexed, CDN image URLs), badges, and colour. Handles PING,
  NOTICE (surfaced, e.g. auth failure). 5 unit tests (emotes, plain text,
  unicode offset, notice, ping).
- `chat.rs` (`ChatHub`): one reconnecting IRC-over-WebSocket connection per
  open channel (`wss://irc-ws.chat.twitch.tv`), **reference-counted** so the
  drawer and a channel window share one socket. Reads anonymously; sends using
  the Phase-1 token (it carries `chat:read`/`chat:edit`). Backoff on drop.
  Streams messages to the UI as `chat:<key>` events.
- Commands: `chat_open`, `chat_close`, `chat_send`.

### Channel windows
- `windows.rs`: double-clicking a tile opens a real second OS window
  (`WebviewWindowBuilder`, same bundle with `?channel=provider:login&name=…`).
  Rust tracks open channel keys and the focus order, broadcasting
  `channels:changed` (list) and `channel:audio` (focused key).
- Command `open_channel` (creates/focuses) and `channel_focused` (focus → audio).
- Window `Destroyed` event removes it, closes its chat viewer, and hands audio
  to the next most-recent window.

### UI
- `Player.svelte`: extracted reusable hls.js player (low/source quality,
  muted/active props, visibility-gated decoding, muted-autoplay fallback,
  retry backoff). Both tiles and channel windows use it.
- `Tile.svelte`: now **double-click = open channel window**, single-click =
  point the chat drawer at this channel, plus an explicit expand button. Mute
  is forced while any channel window is open (see store `effectiveMuted`).
- `ChannelView.svelte`: the channel-window page — source-quality video left,
  `Chat` right, its own mute button. Claims audio on focus; mutes when another
  window takes focus.
- `Drawer.svelte`: collapsible right-hand chat panel on the dashboard, pointed
  at the selected channel. (Redemptions panel slot is phase 4.)
- `Chat.svelte`: shared chat view — live log (cap 250), emote/badge rendering,
  autoscroll with a "new messages" jump, send box (disabled until Twitch
  connected). Used by the drawer and the channel window.
- Store: `selected`, `drawerOpen`, `channelWindows`, `effectiveMuted` (tiles
  mute while a channel window is open), `select()`.
- App routes to `ChannelView` when `?channel=` is present, else the dashboard.
- `capabilities/default.json` now covers `chan-*` windows.

### Mute coordination (spec §3.4)
- Open a channel window → `channels:changed` non-empty → dashboard tiles all
  mute (their persisted unmute intent is remembered).
- Close the last channel window → list empty → tiles restore their unmute set.
- Among open channel windows, `channel:audio` names the one that plays; others
  mute their own video until focused.

## Verified (Linux, in CI sandbox)
- `cargo test`: 8/8 (3 hls + 5 chat). `cargo clippy`: clean. `cargo build`: links.
- `npm run check`: 0 errors / 0 warnings. `npm run build`: OK.

## NOT verified (needs the user's PC)
1. Double-click a tile → channel window opens with video + chat.
2. Dashboard mutes on open, restores on close; multi-window audio follows focus.
3. Chat messages stream in with emotes/badges; sending works once Twitch is
   connected (reconnect/anonymous read if not).
4. Drawer opens, follows tile selection, collapses.

## Known gaps / next
- Redemptions panel + popout/drag = phase 4 (needs unofficial reward-list &
  redeem GQL; isolated in `providers/twitch/`).
- Emote providers (7TV/BTTV/FFZ) and badge images are basic/native only.
- No channel-window layout persistence yet (size/position).
