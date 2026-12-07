# CHANGES_16 — Bonus chest auto-claim

Date: 2026-12-06. Requested by the user; reverses the earlier "no automatic
bonus claim" decision recorded in `BUILD_SPEC_V2.md` (new entry there).

## What changed
- `providers/twitch/points.rs`: the module now covers both halves of channel
  points — manual redemptions, and an opt-in bonus-chest sweep. Per channel it
  reads `self.communityPoints.availableClaim.id` from the existing
  `ChannelPointsContext` query, then sends the site's own
  `claimCommunityPoints` mutation with that `claimID`. Requests are spaced
  400 ms apart, live channels only. A claim id is remembered for the session so
  a slow-to-clear response can't be counted twice. Watch time is not simulated:
  if Twitch isn't offering a chest, nothing happens.
- `spawn_bonus` (started in `lib.rs`) re-reads `auto_claim_bonus` every
  `BONUS_EVERY` (90 s); with the setting off it does nothing. Success emits
  `points:bonus` with the running total and logs at info; per-channel failures
  stay at debug, since there is nothing for the user to act on.
- `settings.rs`: `auto_claim_bonus`, default **false**. Surfaced through
  `get_settings` / `save_settings` and the existing auto-save in the Settings
  sheet.
- `commands.rs`: `bonus_claimed` returns the session count (mirrored in
  `api.ts` / `types.ts`); the UI store holds it in `store.bonusClaims`.
- `Settings.svelte`: a switch under Accounts, shown once rewards are linked,
  with "N claimed this session" — this is the per-session counter. The same
  counter also sits under the Calendar card in the Info tab (`Summary.svelte`).
- Docs: `CLAUDE.md`, `app/README.md`, `BUILD_SPEC_V2.md` and the `points.rs`
  header no longer say this module is user-initiated only.

## Verified
- `cargo test` 21/21; `cargo clippy --all-targets` clean apart from the two
  pre-existing `doc_overindented_list_items` warnings in `usercard.rs`;
  `npm run check` 0/0.

## NOT verified — needs the running app on Windows
- That the real GQL responses contain `availableClaim` / accept the claim
  mutation for these channels, and that a chest appears while a channel is
  muted or in a collapsed section. Run `npm run app:dev`, link rewards, enable
  Auto-claim bonus chests, and watch the log for "claimed a channel-points
  bonus" plus the Settings counter.
