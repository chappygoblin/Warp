# CHANGES_10 — v2 Phase 4: channel-point redemptions (manual, user-initiated)

Date: 2026-10-31. Spec: `docs/BUILD_SPEC_V2.md` §3.5/§3.7, phase 4.

> Scope guard: this is the **manual** redemptions feature the project asks for
> — the user sees a channel's rewards and clicks to spend points they already
> have. The "auto-click the bonus so I never see it" idea stays removed (see
> BUILD_SPEC_V2 "Decisions locked"); nothing here fires without a click.

## What was built

### Core — `providers/twitch/points.rs`
- A **separate, optional** Twitch sign-in via OAuth **device-code** (the TV
  client), because viewer-side redemption is not in the Helix developer API.
  Token stored in Windows Credential Manager (`twitch-points`), with refresh.
- `rewards(login)`: the channel's custom rewards (id, title, cost, prompt,
  needs-input, colour, image, enabled/paused/in-stock) + the user's balance,
  via the `ChannelPointsContext` GQL persisted query + integrity header.
- `redeem(channel_id, reward_id, cost, title, input)`: the redeem mutation.
  Called **only** from an explicit UI click.
- No watch-time, no spade, no auto-claim — deliberately absent.

### Commands + wiring
- `points_link_start` / `points_link_wait` / `points_unlink` / `points_status`,
  `rewards_list(channel)`, `redeem_reward(...)`, `open_redeem(...)`.
- `TwitchPoints` lives on the `Twitch` provider (`state.twitch.points`).
- `windows.rs::open_redeem`: pops the panel out into its own `redeem-*` window.
- Capability extended to `redeem-*` windows; `opener:allow-open-url` added so
  the device-code verification URL opens in the browser.

### UI
- `Redemptions.svelte`: rewards grid (colour/image/cost), balance, affordability
  dimming, paused/out-of-stock tags, input prompt modal for rewards that need
  text, redeem feedback toast, refresh. If not linked, shows a one-click
  device-code link flow (opens twitch.tv/activate, waits for approval).
- `SidePanel.svelte`: shared **tabbed** panel (Chat | Redeem) used by both the
  dashboard drawer and the channel window; a pop-out button (drawer only) opens
  the Redemptions panel in its own window.
- `Drawer.svelte` and `ChannelView.svelte` now use `SidePanel` (chat + redeem),
  not just chat.
- `App.svelte`: new route `?panel=redeem` renders the Redemptions panel alone
  (the popout window).
- `Settings.svelte`: a "Channel-point redemptions" row under Twitch to link /
  unlink the redemptions account, with status.

## Verified (Linux sandbox)
- `cargo test` 8/8; `cargo clippy` clean; `cargo build` links.
- `npm run check` 0/0; `npm run build` OK.

## NOT verified (needs the user's PC + a linked account)
1. Settings → link redemptions (device code → approve → "Linked as …").
2. Open the drawer / a channel window → **Redeem** tab lists the channel's
   rewards with your balance.
3. Click an affordable reward (and fill the prompt where required) → it redeems
   and the balance drops; unaffordable/paused rewards are dimmed.
4. Pop-out button opens the redemptions in its own window.

## Known gaps / notes
- The redeem GQL is unofficial; the persisted-query hash or mutation may change
  and would surface as an error in the panel. Isolated in `points.rs`.
- Dragging a popped-out panel back into the drawer is not implemented; the
  popout + in-drawer tab cover the requirement for now.
- Redemptions are Twitch-only (YouTube/Kick have no viewer equivalent).
