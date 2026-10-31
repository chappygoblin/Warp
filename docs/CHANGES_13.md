# CHANGES_13 — v2 Phase 7: stream summary panel

Date: 2026-10-31. Spec: `docs/BUILD_SPEC_V2.md` phase 7 (local stats).

## What was built
- **Backend history** (`src/summary.rs`): each live-poll sweep folds into a
  per-channel `History` — viewer samples (~1/min, capped), title & category
  change log, start time, first-seen. Entries prune 30 min after a stream ends.
  Stored on `AppState.summary`; `poller` records before storing results.
  Command `stream_summary(provider, channel)`.
- **Summary UI** (`Summary.svelte`), added as an **Info** tab in `SidePanel`
  (so it's in the drawer and every channel window):
  - Uptime, current viewers, and a live **chat pulse** (messages/min over a
    rolling 5-min window) computed from a ref-counted chat subscription.
  - Viewer **sparkline** (inline SVG) with min/max.
  - **Top emotes** in the window.
  - Now-playing title/category, plus category- and title-change timelines.

## Verified (Linux sandbox)
- `cargo test` 12/12; `cargo clippy` clean; `cargo build` links; `npm run check` 0/0.

## Notes
- Stats are session-local (not persisted across restarts) and build up over the
  first few polls after a stream goes live.
- Chat pulse needs chat reachable for that provider (Twitch/YouTube now; Kick
  once its Cloudflare issue is resolved).
