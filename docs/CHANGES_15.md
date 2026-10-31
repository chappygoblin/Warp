# CHANGES_15 — Liquid Glass UI overhaul

Date: 2026-10-31. Applied the user's `apple-design` skill. Full review:
`docs/DESIGN_REVIEW.md`.

## What changed
- New token system in `src/styles.css`: semantic content vs. glass layers,
  light + dark via `prefers-color-scheme` (no in-app toggle), a soft aurora
  background, `prefers-reduced-transparency` / `prefers-reduced-motion`
  fallbacks, `:focus-visible` rings, restyled buttons.
- **Liquid Glass** (`backdrop-filter`) applied to the floating functional layer
  only — top bar, drawer + edge tab, Settings panel, channel-window bottom bar
  and chat column, redemption prompt. Content (tiles, video, chat log, inputs)
  stays solid, per the HIG rule.
- Tile polish: hover lift, consistent radii.

## Verified
- `npm run check` 0/0; `npm run build` OK. (Rust untouched.)

## NOT verified — needs the running app on Windows (see "Testing" below).
