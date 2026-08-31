// ---------------------------------------------------------------------------
// Centralised Twitch DOM selectors for the auto channel-point collector.
//
// Twitch ships DOM changes constantly, so every selector the injector relies on
// lives here. When collection stops working, update THIS file only.
//
// Each entry is an ordered list of candidate selectors; the injector tries them
// in order and uses the first visible match. Keep the most specific/most likely
// selector first and leave older ones as fallbacks.
//
// Last reviewed: 2025 selector family. See docs/BUILD_SPEC.md 3.4.
// ---------------------------------------------------------------------------

export const twitchSelectors = {
  // The little floating "chest" bonus button that appears every ~15 min.
  // NOTE: keep these SPECIFIC to the claim chest. Do NOT add broad catch-alls
  // like `community-points-summary button:not([disabled])` — that matches the
  // always-present points-balance button and the injector click-loops on it.
  claimBonusButton: [
    'button[aria-label*="Claim Bonus" i]',
    'button.claimable-bonus__button',
    '.claimable-bonus__button',
    '.claimable-bonus__icon',
  ],

  // The interactive "collect" / community-moments overlay that pops mid-stream.
  communityMoment: [
    '[data-test-selector="community-moments-root"] button:not([disabled])',
    '.community-points-summary button[aria-label*="Claim" i]',
    'button[data-test-selector="checkout-community-moment-button"]',
    '.moments-toast button',
  ],

  // Elements whose text holds the current channel points balance (best effort).
  pointsBalance: [
    '[data-test-selector="balance-string"]',
    '[data-test-selector="RewardCenter-balance"] span',
    '.community-points-summary [data-test-selector="balance-string"]',
    '.community-points-summary .tw-animated-number',
  ],

  // Wrapper we watch with a MutationObserver so claims fire the instant the
  // button appears rather than only on the poll tick.
  pointsSummaryRoot: [
    '[data-test-selector="community-points-summary"]',
    '.community-points-summary',
    '#live-channel-stream-information',
  ],

  // Player mute button — clicked best-effort by the mute injector in addition to
  // forcing every <video> element muted.
  playerMuteButton: [
    'button[data-a-target="player-mute-unmute-button"]',
    'button[aria-label="Mute (m)"]',
    'button[aria-label="Unmute (m)"]',
    '.video-player__container button[aria-label*="ute" i]',
  ],
};

export default twitchSelectors;
