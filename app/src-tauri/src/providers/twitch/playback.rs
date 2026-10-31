//! Native Twitch playback: get a playback access token from Twitch's web GQL
//! endpoint, then build the usher HLS master playlist URL (the same approach
//! streamlink uses). UNOFFICIAL — may break when Twitch changes internals.

use anyhow::{anyhow, Context};
use rand::Rng;
use serde_json::json;
use url::Url;

/// Twitch's own web-player client id (public; used by every third-party player).
pub const WEB_CLIENT_ID: &str = "kimne78kx3ncx6brgo4mv6wki5h1ko";
const GQL_URL: &str = "https://gql.twitch.tv/gql";

const PLAYBACK_QUERY: &str = r#"query PlaybackAccessToken_Template($login: String!, $isLive: Boolean!, $vodID: ID!, $isVod: Boolean!, $playerType: String!) {  streamPlaybackAccessToken(channelName: $login, params: {platform: "web", playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isLive) {    value    signature    __typename  }  videoPlaybackAccessToken(id: $vodID, params: {platform: "web", playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isVod) {    value    signature    __typename  }}"#;

pub async fn master_url(http: &reqwest::Client, login: &str) -> anyhow::Result<String> {
    let body = json!({
        "operationName": "PlaybackAccessToken_Template",
        "query": PLAYBACK_QUERY,
        "variables": { "isLive": true, "login": login, "isVod": false, "vodID": "", "playerType": "site" }
    });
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

    let mut u = Url::parse(&format!("https://usher.ttvnw.net/api/channel/hls/{}.m3u8", login.to_lowercase()))?;
    u.query_pairs_mut()
        .append_pair("allow_source", "true")
        .append_pair("allow_audio_only", "true")
        .append_pair("fast_bread", "true")
        .append_pair("playlist_include_framerate", "true")
        .append_pair("player", "twitchweb")
        // WebView2 decodes H.264 everywhere; HEVC/AV1 are not guaranteed.
        .append_pair("supported_codecs", "avc1")
        .append_pair("p", &rand::thread_rng().gen_range(100_000..10_000_000).to_string())
        .append_pair("sig", sig)
        .append_pair("token", value);
    Ok(u.into())
}
