//! YouTube provider: Google OAuth, subscriptions, quota-free `/live` detection
//! (ported from v1), native HLS playback from `hlsManifestUrl`, and liveChat.

pub mod auth;
pub mod chat;

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, bail};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tokio::sync::{Mutex, RwLock};

use super::{Account, LiveStream, Provider, ProviderId};
use crate::secrets;
use crate::settings::Settings;

const SECRET_KEY: &str = "youtube";
const SUBS_TTL_MS: i64 = 24 * 3600 * 1000;
const BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct GoogleAuth {
    access_token: String,
    refresh_token: Option<String>,
    /// Unix ms.
    expires_at: i64,
    channel_id: Option<String>,
    channel_title: Option<String>,
}

#[derive(Clone)]
struct Sub {
    channel_id: String,
    title: String,
    thumbnail: String,
}

struct SubsCache {
    fetched_at: i64,
    items: Vec<Sub>,
}

#[derive(Clone, Default)]
struct LiveEntry {
    video_id: Option<String>,
    title: Option<String>,
    etag: Option<String>,
    live: bool,
}

#[derive(Default)]
pub struct YouTube {
    http: reqwest::Client,
    settings: Option<Arc<RwLock<Settings>>>,
    auth: RwLock<Option<GoogleAuth>>,
    subs: Mutex<Option<SubsCache>>,
    live: Mutex<HashMap<String, LiveEntry>>,
}

impl YouTube {
    pub fn new(http: reqwest::Client, settings: Arc<RwLock<Settings>>) -> Self {
        let auth = secrets::load(SECRET_KEY).and_then(|s| serde_json::from_str(&s).ok());
        if auth.is_some() {
            tracing::info!("restored YouTube session");
        }
        Self { http, settings: Some(settings), auth: RwLock::new(auth), subs: Mutex::new(None), live: Mutex::new(HashMap::new()) }
    }

    async fn creds(&self) -> (String, String) {
        match &self.settings {
            Some(s) => {
                let g = s.read().await;
                (g.google_client_id.clone(), g.google_client_secret.clone())
            }
            None => (String::new(), String::new()),
        }
    }

    fn save(&self, a: &GoogleAuth) {
        if let Ok(s) = serde_json::to_string(a) {
            if let Err(e) = secrets::store(SECRET_KEY, &s) {
                tracing::warn!("could not save YouTube token: {e:#}");
            }
        }
    }

    pub async fn login(&self, open: impl FnOnce(&str) -> anyhow::Result<()>) -> anyhow::Result<Account> {
        let (cid, secret) = self.creds().await;
        let grant = auth::authorize(&self.http, &cid, &secret, open).await?;
        let (channel_id, channel_title) = self.fetch_channel(&grant.access_token).await.unwrap_or((None, None));
        let a = GoogleAuth {
            access_token: grant.access_token,
            refresh_token: grant.refresh_token,
            expires_at: crate::poller::now_ms() + grant.expires_in * 1000,
            channel_id: channel_id.clone(),
            channel_title: channel_title.clone(),
        };
        self.save(&a);
        let account = Account {
            id: channel_id.clone().unwrap_or_default(),
            login: channel_id.unwrap_or_default(),
            display_name: channel_title.unwrap_or_else(|| "YouTube".into()),
            avatar: None,
        };
        *self.auth.write().await = Some(a);
        tracing::info!("YouTube connected");
        Ok(account)
    }

    pub async fn logout(&self) {
        *self.auth.write().await = None;
        *self.subs.lock().await = None;
        self.live.lock().await.clear();
        secrets::delete(SECRET_KEY);
    }

    /// A valid access token, refreshed if within 60s of expiry.
    async fn token(&self) -> anyhow::Result<String> {
        let cur = self.auth.read().await.clone().ok_or_else(|| anyhow!("not signed in to YouTube"))?;
        if cur.expires_at - crate::poller::now_ms() > 60_000 {
            return Ok(cur.access_token);
        }
        let Some(rt) = cur.refresh_token.clone() else { bail!("YouTube session expired — reconnect in Settings") };
        let (cid, secret) = self.creds().await;
        let (access, expires_in) = auth::refresh(&self.http, &cid, &secret, &rt).await.map_err(|e| {
            tracing::warn!("YouTube refresh failed: {e:#}");
            anyhow!("YouTube session expired — reconnect in Settings")
        })?;
        let mut a = cur;
        a.access_token = access.clone();
        a.expires_at = crate::poller::now_ms() + expires_in * 1000;
        self.save(&a);
        *self.auth.write().await = Some(a);
        Ok(access)
    }

    async fn fetch_channel(&self, token: &str) -> anyhow::Result<(Option<String>, Option<String>)> {
        let v: serde_json::Value = self
            .http
            .get("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true")
            .bearer_auth(token)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let it = &v["items"][0];
        Ok((it["id"].as_str().map(str::to_string), it["snippet"]["title"].as_str().map(str::to_string)))
    }

    async fn ensure_subs(&self) -> anyhow::Result<Vec<Sub>> {
        {
            let g = self.subs.lock().await;
            if let Some(c) = g.as_ref() {
                if crate::poller::now_ms() - c.fetched_at < SUBS_TTL_MS {
                    return Ok(c.items.clone());
                }
            }
        }
        let token = self.token().await?;
        let mut items = Vec::new();
        let mut page = String::new();
        for _ in 0..60 {
            let mut url = url::Url::parse("https://www.googleapis.com/youtube/v3/subscriptions")?;
            url.query_pairs_mut()
                .append_pair("part", "snippet")
                .append_pair("mine", "true")
                .append_pair("maxResults", "50")
                .append_pair("order", "alphabetical");
            if !page.is_empty() {
                url.query_pairs_mut().append_pair("pageToken", &page);
            }
            let v: serde_json::Value = self.http.get(url).bearer_auth(&token).send().await?.error_for_status()?.json().await?;
            for it in v["items"].as_array().unwrap_or(&vec![]).iter() {
                let sn = &it["snippet"];
                if let Some(cid) = sn["resourceId"]["channelId"].as_str() {
                    items.push(Sub {
                        channel_id: cid.to_string(),
                        title: sn["title"].as_str().unwrap_or("").to_string(),
                        thumbnail: sn["thumbnails"]["default"]["url"].as_str().unwrap_or("").to_string(),
                    });
                }
            }
            page = v["nextPageToken"].as_str().unwrap_or("").to_string();
            if page.is_empty() {
                break;
            }
        }
        tracing::info!("YouTube: {} subscriptions", items.len());
        *self.subs.lock().await = Some(SubsCache { fetched_at: crate::poller::now_ms(), items: items.clone() });
        Ok(items)
    }

    /// Fetch one channel's `/live` page and parse live status + videoId + title.
    /// No API quota.
    async fn check_live(&self, sub: &Sub, prev: &LiveEntry) -> anyhow::Result<LiveEntry> {
        let url = format!("https://www.youtube.com/channel/{}/live?hl=en", sub.channel_id);
        let mut req = self.http.get(&url).header("User-Agent", BROWSER_UA).header("Accept-Language", "en-US,en;q=0.9");
        if let Some(e) = &prev.etag {
            req = req.header("If-None-Match", e);
        }
        let res = req.send().await?;
        if res.status() == reqwest::StatusCode::NOT_MODIFIED {
            return Ok(prev.clone());
        }
        let etag = res.headers().get(reqwest::header::ETAG).and_then(|v| v.to_str().ok()).map(str::to_string);
        let html = res.text().await?;
        let (live, video_id, title) = parse_live_html(&html);
        Ok(LiveEntry { video_id, title, etag, live })
    }

    /// The current live videoId for a channel (for playback / chat).
    async fn video_id(&self, channel_id: &str) -> Option<String> {
        self.live.lock().await.get(channel_id).and_then(|e| e.video_id.clone())
    }
}

/// Parse a `/live` page: (is_live, video_id, title). Mirrors v1's heuristic.
fn parse_live_html(html: &str) -> (bool, Option<String>, Option<String>) {
    if html.len() < 500 {
        return (false, None, None);
    }
    let canon = capture(html, r#"<link rel="canonical" href=""#, '"');
    let canonical_is_watch = canon.as_deref().map(|c| c.contains("watch?v=")).unwrap_or(false);
    let video_id = canon
        .as_deref()
        .and_then(|c| c.split("watch?v=").nth(1).map(|s| s.chars().take_while(|c| c.is_alphanumeric() || *c == '-' || *c == '_').collect::<String>()))
        .filter(|s| s.len() >= 6)
        .or_else(|| capture(html, r#""videoId":""#, '"'));
    let has_is_live = html.contains("\"isLive\":true") || html.contains("\"isLiveNow\":true");
    let has_broadcast = html.contains("\"isLiveBroadcast\":true");
    let has_hls = html.contains("\"hlsManifestUrl\":\"");
    let live_badge = html.contains("\"style\":\"LIVE\"") || html.contains("BADGE_STYLE_TYPE_LIVE_NOW");
    let live = video_id.is_some() && (canonical_is_watch || has_hls) && (has_is_live || has_broadcast || has_hls || live_badge);
    let title = capture(html, r#"<meta name="title" content=""#, '"').map(|t| decode_entities(&t));
    (live, video_id, title)
}

/// Extract the HLS master playlist url from a watch/live page.
fn extract_hls(html: &str) -> Option<String> {
    capture(html, "\"hlsManifestUrl\":\"", '"').map(|u| u.replace("\\/", "/").replace("\\u0026", "&"))
}

fn capture(hay: &str, needle: &str, end: char) -> Option<String> {
    let start = hay.find(needle)? + needle.len();
    let rest = &hay[start..];
    let stop = rest.find(end)?;
    Some(rest[..stop].to_string())
}

fn decode_entities(s: &str) -> String {
    s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">")
}

#[async_trait::async_trait]
impl Provider for YouTube {
    fn id(&self) -> ProviderId {
        ProviderId::Youtube
    }
    fn name(&self) -> &'static str {
        "YouTube"
    }
    fn available(&self) -> bool {
        true
    }

    async fn account(&self) -> Option<Account> {
        self.auth.read().await.as_ref().map(|a| Account {
            id: a.channel_id.clone().unwrap_or_default(),
            login: a.channel_id.clone().unwrap_or_default(),
            display_name: a.channel_title.clone().unwrap_or_else(|| "YouTube".into()),
            avatar: None,
        })
    }

    async fn followed_live(&self) -> anyhow::Result<Vec<LiveStream>> {
        if self.auth.read().await.is_none() {
            return Ok(Vec::new());
        }
        let subs = self.ensure_subs().await?;
        let exclude = match &self.settings {
            Some(s) => s.read().await.youtube_exclude.iter().cloned().collect::<std::collections::HashSet<_>>(),
            None => Default::default(),
        };
        let targets: Vec<Sub> = subs.into_iter().filter(|s| !exclude.contains(&s.channel_id)).collect();

        let prev = self.live.lock().await.clone();
        // Bounded-concurrency sweep of the quota-free /live pages.
        let results: Vec<(String, String, LiveEntry)> = futures_util::stream::iter(targets)
            .map(|sub| {
                let prev_entry = prev.get(&sub.channel_id).cloned().unwrap_or_default();
                async move {
                    let entry = self.check_live(&sub, &prev_entry).await.unwrap_or(LiveEntry { live: false, ..prev_entry });
                    (sub.channel_id.clone(), sub.title.clone(), sub.thumbnail.clone(), entry)
                }
            })
            .buffer_unordered(6)
            .map(|(cid, title, thumb, entry)| (format!("{cid}\u{1}{title}\u{1}{thumb}"), cid, entry))
            .collect()
            .await;

        let mut cache = self.live.lock().await;
        let mut live = Vec::new();
        for (packed, channel_id, entry) in results {
            let mut parts = packed.splitn(3, '\u{1}');
            let _ = parts.next();
            let title = parts.next().unwrap_or("").to_string();
            let thumb = parts.next().unwrap_or("").to_string();
            if entry.live {
                if let Some(vid) = &entry.video_id {
                    live.push(LiveStream {
                        provider: ProviderId::Youtube,
                        channel_id: channel_id.clone(),
                        login: channel_id.clone(),
                        display_name: title.clone(),
                        title: entry.title.clone().unwrap_or_default(),
                        category: String::new(),
                        viewers: 0,
                        started_at: String::new(),
                        thumbnail: Some(format!("https://i.ytimg.com/vi/{vid}/mqdefault.jpg")),
                        avatar: if thumb.is_empty() { None } else { Some(thumb) },
                    });
                }
            }
            cache.insert(channel_id, entry);
        }
        Ok(live)
    }

    async fn resolve_playback(&self, channel: &str) -> anyhow::Result<String> {
        // `channel` is the YouTube channelId; fetch the live page for its HLS.
        let url = format!("https://www.youtube.com/channel/{channel}/live?hl=en");
        let html = self
            .http
            .get(&url)
            .header("User-Agent", BROWSER_UA)
            .timeout(Duration::from_secs(15))
            .send()
            .await?
            .error_for_status()?
            .text()
            .await?;
        extract_hls(&html).ok_or_else(|| anyhow!("no live HLS stream for this channel (members-only or ended?)"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_live_watch_page() {
        let html = format!(
            "{}<link rel=\"canonical\" href=\"https://www.youtube.com/watch?v=abc123DEF\"><meta name=\"title\" content=\"Big &amp; Live\">\"isLive\":true \"hlsManifestUrl\":\"https:\\/\\/x.googlevideo.com\\/a.m3u8\"",
            "x".repeat(600)
        );
        let (live, vid, title) = parse_live_html(&html);
        assert!(live);
        assert_eq!(vid.as_deref(), Some("abc123DEF"));
        assert_eq!(title.as_deref(), Some("Big & Live"));
        assert_eq!(extract_hls(&html).as_deref(), Some("https://x.googlevideo.com/a.m3u8"));
    }

    #[test]
    fn offline_channel_not_live() {
        let html = format!("{}<link rel=\"canonical\" href=\"https://www.youtube.com/channel/UCxyz\">", "y".repeat(600));
        assert!(!parse_live_html(&html).0);
    }
}
