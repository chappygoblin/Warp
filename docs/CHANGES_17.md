# CHANGES_17 — Bonus-chest probe, and why the counter stays at 0

Date: 2026-12-07. Investigation of "Auto-claim bonus chests always says 0".

## What was found

Running the new probe against live Twitch with the stored redemptions session
returned, for a live channel:

```json
"balance": 0,
"availableClaim": null,
"communityPoints": { "__typename": "CommunityPointsProperties", "availableClaim": null, "balance": 0, ... }
```

So the session, the persisted `ChannelPointsContext` query and the integrity
header all work, and the query does expose `availableClaim` — Twitch is simply
not offering a chest. It never will from this app alone: Twitch credits
channel-points watch time from the player's `minute-watched` heartbeats (the
legacy `https://spade.twitch.tv/track` endpoint; the `sendSpadeEvents` GQL
mutation credits drops instead). Warp plays HLS through its own `hls://` proxy
and sends none of these — there is no heartbeat code anywhere in the tree.

No credited watch minutes means no passive points and no chest, so the sweep has
nothing to claim on any channel, however long the app runs. That contradicts the
premise recorded in `CHANGES_16` and `BUILD_SPEC_V2.md` that Twitch "already
offers" chests independently of the client: it only offers them after crediting
watch time from a player heartbeat.

Consequence: the counter reading 0 is correct behaviour, not a counting bug. The
sweep, the claim mutation and the counter were never the broken part.

## What changed

- `providers/twitch/points.rs`
  - `probe_bonus(login, claim)` + `BonusProbe`: one request for the raw
    `communityPoints` node, the parsed claim id, the balance, and optionally a
    real claim followed by a balance re-read.
  - `claim_and_count(...)`: the claim, session counter and dedupe list in one
    place, used by both the sweep and the probe, so the probe exercises the same
    code path the sweep uses.
  - `sweep_bonus` now logs a per-sweep summary at debug
    (`bonus sweep live=… offered=… errors=…`) and logs when it is skipped because
    rewards are not linked. Previously it was silent when nothing was offered,
    which reads exactly like a broken feature.
- `src/diag.rs`, `src/bin/points-diag.rs`, `lib.rs`: a developer binary.
- `src-tauri/Cargo.toml`: `default-run = "warp-app"`, because a second binary
  makes bare `cargo run` ambiguous and that is what `tauri dev`/`tauri build`
  invoke.

```powershell
cd app
npm run points:diag -- <channel-login>           # read-only snapshot
npm run points:diag -- <channel-login> --claim   # also send the claim
```

It reads the stored session from Credential Manager, prints the raw JSON and a
verdict, and never prints a token. `--claim` is the only part that writes.

## Verified

- `cargo clippy --all-targets` clean; `cargo test` green. No unit test covers
  the new code (it is all network I/O).
- Probe executed on 2026-12-07 against `monstercat` with the real stored
  session: authenticated, `channelId 27446517`, `balance 0`,
  `availableClaim null`, `communityPoints` present.

## NOT verified

- A successful claim, because no chest could be offered. `--claim` is what
  exercises (1) opening the chest, (2) the points delta and (3) the counter, and
  it needs a channel where a chest is actually on offer — i.e. one whose watch
  time is being credited by some other client.

## Open decision

A non-zero counter requires reporting watch time. `CLAUDE.md` currently rules
that out ("watch time is never simulated"). Reporting real playback is not
simulation, but the sweep as written claims on *every* live channel, muted and
background ones included, which would be farming rather than reporting what the
user is watching. Either:

1. Accept the feature as-is: it only helps accounts whose points already accrue
   from somewhere else (a Twitch tab open in a browser), and say so in the UI; or
2. Report `minute-watched` only for the channel actually playing with audio, and
   restrict the bonus sweep to that channel, then update the rule in `CLAUDE.md`
   to describe that explicitly.
