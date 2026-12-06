//! Native Twitch playback: get a playback access token from Twitch's web GQL
//! endpoint, then build the usher HLS master playlist URL (the same approach
//! streamlink uses). UNOFFICIAL — may break when Twitch changes internals.
//!
//! The token decides whether Twitch inserts ads. Requested anonymously, Twitch
//! treats the app as a logged-out viewer and the user's subscriber / Turbo
//! ad-free benefits don't apply. Order tried: the twitch.tv web session
//! (webauth.rs — the only one Twitch applies sub ad-free to), then the TV-client
//! redemptions session, then anonymous. Every fallback is logged as a warning.

use anyhow::{anyhow, Context};
use rand::Rng;
use serde_json::json;
use url::Url;

/// Twitch's own web-player client id (public; used by every third-party player).
pub const WEB_CLIENT_ID: &str = "kimne78kx3ncx6brgo4mv6wki5h1ko";
const GQL_URL: &str = "https://gql.twitch.tv/gql";

pub(crate) const PLAYBACK_QUERY: &str = r#"query PlaybackAccessToken_Template($login: String!, $isLive: Boolean!, $vodID: ID!, $isVod: Boolean!, $playerType: String!) {  streamPlaybackAccessToken(channelName: $login, params: {platform: "web", playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isLive) {    value    signature    __typename  }  videoPlaybackAccessToken(id: $vodID, params: {platform: "web", playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isVod) {    value    signature    __typename  }}"#;

/// The GQL body for a live playback token.
pub(crate) fn token_request(login: &str) -> serde_json::Value {
    json!({
        "operationName": "PlaybackAccessToken_Template",
        "query": PLAYBACK_QUERY,
        "variables": { "isLive": true, "login": login, "isVod": false, "vodID": "", "playerType": "site" }
    })
}

/// (value, signature) from a PlaybackAccessToken response, if present.
pub(crate) fn token_from(v: &serde_json::Value) -> Option<(String, String)> {
    let tok = &v["data"]["streamPlaybackAccessToken"];
    Some((tok["value"].as_str()?.to_string(), tok["signature"].as_str()?.to_string()))
}

pub async fn master_url(
    http: &reqwest::Client,
    web: &super::webauth::TwitchWeb,
    points: &super::points::TwitchPoints,
    login: &str,
) -> anyhow::Result<String> {
    // 1. twitch.tv web session: the only one Twitch applies sub ad-free to.
    let mut got: Option<(String, String, &str)> = None;
    match web.playback_token(&token_request(login)).await {
        Some(Ok(v)) => got = token_from(&v).map(|(a, b)| (a, b, "web")),
        Some(Err(e)) => tracing::warn!("ad-free (web) playback token failed for {login}, falling back: {e:#}"),
        None => {}
    }
    // 2. TV-client redemptions session (knows who you are, but no sub benefits).
    if got.is_none() {
        got = points.playback_token(login).await.map(|(a, b)| (a, b, "signed-in-tv"));
    }
    // 3. Anonymous.
    let (value, sig, source) = match got {
        Some(t) => t,
        None => {
            let (v, s) = anonymous_token(http, login).await?;
            (v, s, "anonymous")
        }
    };
    if let Ok(info) = serde_json::from_str::<serde_json::Value>(&value) {
        // user_id tells us whether Twitch bound the token to the user at all:
        // null on a "signed-in" token means the session was ignored for playback;
        // set + subscriber=false on a channel you sub to means Twitch knows who
        // you are but isn't applying sub benefits for this client.
        tracing::debug!(
            channel = login,
            source,
            user_id = ?info["user_id"],
            show_ads = ?info["show_ads"].as_bool(),
            hide_ads = ?info["hide_ads"].as_bool(),
            subscriber = ?info["subscriber"].as_bool(),
            turbo = ?info["turbo"].as_bool(),
            "twitch playback token"
        );
    }
    build_url(login, &value, &sig)
}

async fn anonymous_token(http: &reqwest::Client, login: &str) -> anyhow::Result<(String, String)> {
    let body = token_request(login);
    let v: serde_json::Value = http
        .post(GQL_URL)
        .header("Client-ID", WEB_CLIENT_ID)
        .json(&body)
        .send()
        .await
        .context("Twitch GQL request failed")?
        .error_for_status()?
        .json()
        .await?;

    let tok = &v["data"]["streamPlaybackAccessToken"];
    let value = tok["value"].as_str().ok_or_else(|| anyhow!("{login} is offline or playback is unavailable"))?;
    let sig = tok["signature"].as_str().ok_or_else(|| anyhow!("missing playback signature"))?;
    Ok((value.to_string(), sig.to_string()))
}

/// Usher request shaped like Twitch's own web player (captured from twitch.tv
/// 2026-11-03). The old streamlink-style request (v1 path, `player=twitchweb`,
/// no session/player fields) got ads on a gifted-sub channel that the browser
/// plays ad-free with an identical token, so Twitch's ad stitching keys on
/// these request fields, not on the token flags.
fn build_url(login: &str, value: &str, sig: &str) -> anyhow::Result<String> {
    use base64::Engine as _;
    let login = login.to_lowercase();
    let mut rng = rand::thread_rng();
    let session: String = (0..32).map(|_| format!("{:x}", rng.gen_range(0..16u8))).collect();
    let acmb = base64::engine::general_purpose::STANDARD.encode(
        json!({ "ClientApp": "twilight", "URL": format!("https://www.twitch.tv/{login}") }).to_string(),
    );
    let mut u = Url::parse(&format!("https://usher.ttvnw.net/api/v2/channel/hls/{login}.m3u8"))?;
    u.query_pairs_mut()
        .append_pair("acmb", &acmb)
        .append_pair("allow_source", "true")
        .append_pair("browser_family", "chrome")
        .append_pair("browser_version", "156.0")
        .append_pair("enable_score", "true")
        .append_pair("fast_bread", "true")
        .append_pair("include_unavailable", "true")
        .append_pair("lang", "en")
        .append_pair("os_name", "Windows")
        .append_pair("os_version", "NT 10.0")
        .append_pair("p", &rng.gen_range(1_000_000..10_000_000).to_string())
        .append_pair("platform", "web")
        .append_pair("play_session_id", &session)
        .append_pair("player_backend", "mediaplayer")
        .append_pair("player_version", "1.58.0-rc.2")
        .append_pair("playlist_include_framerate", "true")
        .append_pair("reassignments_supported", "true")
        .append_pair("sig", sig)
        // WebView2 decodes H.264 everywhere; HEVC/AV1 are not guaranteed.
        .append_pair("supported_codecs", "h264")
        .append_pair("token", value)
        .append_pair("transcode_mode", "cbr_v1");
    Ok(u.into())
}
