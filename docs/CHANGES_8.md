# CHANGES_8 — v2 Phase 1: Rust + Tauri skeleton, Twitch, dashboard sections

Date: 2026-10-31. Spec: `docs/BUILD_SPEC_V2.md` §6 phase 1.

## What was built (`app/`)

- **Tauri v2 app**: Rust core (`app/src-tauri`) + Svelte 5/TypeScript UI (`app/src`).
  The legacy Electron app in `src/` is untouched and still runs.
- **Provider trait** (`providers/mod.rs`): `id`, `name`, `available`, `account`,
  `followed_live`, `resolve_playback`. Twitch implemented. YouTube and Kick are
  placeholder providers (`available() == false`), so their sections render as
  "arrives in phase N".
- **Twitch auth** (`providers/twitch/auth.rs`): implicit grant ported from v1.
  Same loopback port 47822 and redirect URL, so the existing Twitch app works.
  Opens the system browser (not an in-app window). Scopes now also include
  `chat:read chat:edit user:read:chat user:write:chat`, so phase 3 chat won't
  need a re-login. Token is validated, the profile is fetched, and the result
  is stored in **Windows Credential Manager** (`keyring`), not in plaintext
  JSON. Logout revokes the token. A 401 from Helix drops the session.
- **Live detection** (`poller.rs`): Helix `streams/followed` (paginated) plus
  avatars via `users` (cached). Interval from settings (default 90 s, min 30).
  Failing providers keep their last list, show the error in the section
  header, and back off exponentially (to 10 min). Refresh retries immediately.
  Results are pushed to the UI as `live:update`.
- **Native playback** (`providers/twitch/playback.rs` + `hls.rs`): web-GQL
  `PlaybackAccessToken` → usher master playlist (H.264 only). All playlist and
  segment traffic goes through the `hls://` custom protocol, which:
  - rewrites every URI back through itself,
  - in `q=low` mode keeps only the lowest-bandwidth video variant,
  - only fetches from an allowlist of provider CDN hosts.
  The UI plays it with hls.js in a plain `<video>`.
- **Dashboard UI**:
  - Sticky top bar: filter box, live count, Refresh, **Mute all**, Settings.
  - One collapsible section per provider, with a brand dot and "N live" chip.
  - Tile grid sorted by viewers. Each tile has a native video, a LIVE·uptime
    pill, viewer count, a speaker button (unmute/mute on demand, several tiles
    can be unmuted at once), an accent outline when audible, and greyscale
    plus a mute icon when muted (the v1 look).
  - Tiles only decode while visible (IntersectionObserver, with a 3 s hide
    grace) and rejoin at the live edge. Collapsed sections render no players.
  - Fatal player errors retry with backoff (3 s → 60 s).
  - Unmuted autoplay that the webview refuses falls back to muted.
  - Settings drawer: Twitch Client ID + redirect URL hint, Connect/Disconnect,
    poll interval.
  - Prefs (collapsed sections, unmuted tiles) persist in `settings.json → ui`.

## Verified

- `npm run check`: 0 errors / 0 warnings. `npm run build`: OK.
- `cargo test`: 3/3 (master `q=low` filtering, relative-URI/`URI=` rewriting,
  host allowlist incl. suffix-spoof). `cargo clippy`: clean. All on Linux.

## NOT verified (needs the user's PC)

- Nothing has run on Windows yet, and no Twitch request has been made: both
  sandboxes block Twitch hosts. First things to test:
  1. `npm run app:dev` builds and opens the window.
  2. Connect Twitch → browser → "Signed in" → the section fills.
  3. Tiles play video. If they stay on "Reconnecting…", the log will show
     whether GQL or usher refused.
  4. Mute all / per-tile unmute; restart keeps unmuted tiles + collapsed sections.
  5. The Credential Manager entry "MultiStream / twitch" exists.

## Known gaps / notes

- Clicking a tile does nothing yet (channel window = phase 3).
- Twitch ads are server-side inserted into the HLS stream and will play in tiles.
- Settings uses JSON, not SQLite; SQLite arrives when there is data worth
  querying (chat cache, points stats).
- Bundle identifier `com.chappy.multistream`, so data dirs differ from v1's
  `%APPDATA%\multistream`. Nothing is migrated (the v1 token store was plaintext anyway).
