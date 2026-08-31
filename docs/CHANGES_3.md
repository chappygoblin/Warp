# CHANGES_3 — user testing fix

## Connect implies Save (src/renderer/settings.js)

User clicked **Connect Twitch** with credential fields filled in but never
persisted, and hit `Twitch Client ID is not set (Settings)` from the main
handler.

Fix:
- New `persistCredsFromInputs()` helper in `wire()` sends the current
  `#c-tw-id` / `#c-gg-id` / `#c-gg-secret` input values to
  `window.api.settings.setCredentials(...)` (same payload as the standalone
  **Save credentials** button, which is unchanged).
- `#tw-login` and `#gg-login` handlers now call `persistCredsFromInputs()`
  first, so Connect auto-saves.
- After the auto-save, if the required field is still empty the handler shows an
  alert and returns instead of firing the OAuth flow:
  - Twitch: `twitchClientId` empty → "Enter your Twitch Client ID above first
    (see docs/SETUP.md)."
  - Google: `googleClientId` or `googleClientSecret` empty → "Enter your Google
    OAuth Client ID and Client Secret above first (see docs/SETUP.md)."
- `#save-creds` now reuses the same helper (no behaviour change).

No other changes this round.
