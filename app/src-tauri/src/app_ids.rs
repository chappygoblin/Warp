//! Warp's own OAuth app registrations, built into the app so people only see
//! a "Connect" button.
//!
//! A Twitch Client ID is public by design: it identifies the app, it is not a
//! password, and Warp's Twitch sign-in (implicit grant) never uses a client
//! secret. The Twitch app registered at dev.twitch.tv must list exactly
//! `providers::twitch::auth::REDIRECT_URI` as its OAuth Redirect URL.
//!
//! `settings.json` can still carry `twitch_client_id` to point a build at a
//! different Twitch app; when it is empty, the built-in one is used.

pub const TWITCH_CLIENT_ID: &str = "uzzifvk1k0c2uomilkn6wwd0g3bvs8";

/// The Client ID to sign in with: the settings override if set, else Warp's own.
pub fn twitch_client_id(override_id: &str) -> String {
    let id = override_id.trim();
    if id.is_empty() { TWITCH_CLIENT_ID.to_string() } else { id.to_string() }
}
