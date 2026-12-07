use anyhow::{anyhow, Context};
use rand::Rng;
use serde_json::json;
use url::Url;

pub const WEB_CLIENT_ID: &str = "kimne78kx3ncx6brgo4mv6wki5h1ko";
const GQL_URL: &str = "https://gql.twitch.tv/gql";

pub(crate) const PLAYBACK_QUERY: &str = r#"query PlaybackAccessToken_Template($login: String!, $isLive: Boolean!, $vodID: ID!, $isVod: Boolean!, $playerType: String!) {  streamPlaybackAccessToken(channelName: $login, params: {platform: "web", playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isLive) {    value    signature    __typename  }  videoPlaybackAccessToken(id: $vodID, params: {platform: "web", playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isVod) {    value    signature    __typename  }}"#;

pub(crate) fn token_request(login: &str) -> serde_json::Value {
    json!({
        "operationName": "PlaybackAccessToken_Template",
        "query": PLAYBACK_QUERY,
        "variables": { "isLive": true, "login": login, "isVod": false, "vodID": "", "playerType": "site" }
    })
}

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
    let mut got: Option<(String, String, &str)> = None;
    match web.playback_token(&token_request(login)).await {
        Some(Ok(v)) => got = token_from(&v).map(|(a, b)| (a, b, "web")),
        Some(Err(e)) => tracing::warn!("ad-free (web) playback token failed for {login}, falling back: {e:#}"),
        None => {}
    }
    if got.is_none() {
        got = points.playback_token(login).await.map(|(a, b)| (a, b, "signed-in-tv"));
    }
    let (value, sig, source) = match got {
        Some(t) => t,
        None => {
            let (v, s) = anonymous_token(http, login).await?;
            (v, s, "anonymous")
        }
    };
    if let Ok(info) = serde_json::from_str::<serde_json::Value>(&value) {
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
        .append_pair("supported_codecs", "h264")
        .append_pair("token", value)
        .append_pair("transcode_mode", "cbr_v1");
    Ok(u.into())
}
