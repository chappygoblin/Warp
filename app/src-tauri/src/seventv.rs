//! Optional 7TV emotes for Twitch chat (Settings → Twitch → "Allow 7TV Emotes",
//! off by default). When on, we fetch 7TV's global emote set plus the channel's
//! set (keyed by the Twitch user id from IRC `room-id`) and turn matching words
//! in chat text into emote fragments. Native Twitch emotes always win: only
//! plain text fragments are scanned.
//!
//! 7TV is a third-party service (not Twitch), so nothing here runs, and no
//! request goes to 7tv.io, unless the setting is on. A failed or missing set
//! just means no 7TV emotes for that channel; chat itself is never affected.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tokio::sync::{Mutex, RwLock};

use crate::chatmsg::Fragment;

const API: &str = "https://7tv.io/v3";
const CDN: &str = "https://cdn.7tv.app/emote";
/// Re-fetch sets this often so newly added channel emotes show up.
const TTL: Duration = Duration::from_secs(15 * 60);
/// After a failed fetch, wait this long before trying again.
const RETRY: Duration = Duration::from_secs(2 * 60);

/// Emote name -> image URL.
pub type EmoteMap = HashMap<String, String>;

struct Entry {
    emotes: Arc<EmoteMap>,
    fetched: Instant,
    ok: bool,
}

impl Entry {
    fn stale(&self) -> bool {
        self.fetched.elapsed() > if self.ok { TTL } else { RETRY }
    }
}

const GLOBAL: &str = "global";

pub struct SevenTv {
    http: reqwest::Client,
    /// Keyed by "global" or a Twitch room id.
    sets: RwLock<HashMap<String, Entry>>,
    in_flight: Mutex<HashSet<String>>,
}

#[derive(Deserialize)]
struct EmoteSet {
    #[serde(default)]
    emotes: Vec<ActiveEmote>,
}

#[derive(Deserialize)]
struct ActiveEmote {
    id: String,
    name: String,
}

#[derive(Deserialize)]
struct User {
    emote_set: Option<EmoteSet>,
}

impl SevenTv {
    pub fn new(http: reqwest::Client) -> Self {
        Self { http, sets: RwLock::new(HashMap::new()), in_flight: Mutex::new(HashSet::new()) }
    }

    /// Start background fetches for the global set and `room_id`'s set if they
    /// are missing or stale. Never blocks chat.
    pub fn ensure(self: &Arc<Self>, room_id: Option<&str>) {
        let mut keys = vec![GLOBAL.to_string()];
        if let Some(r) = room_id.filter(|r| !r.is_empty()) {
            keys.push(r.to_string());
        }
        for key in keys {
            let me = self.clone();
            tauri::async_runtime::spawn(async move { me.refresh(key).await });
        }
    }

    async fn refresh(&self, key: String) {
        if let Some(e) = self.sets.read().await.get(&key) {
            if !e.stale() {
                return;
            }
        }
        if !self.in_flight.lock().await.insert(key.clone()) {
            return; // someone else is already fetching it
        }
        let result = self.fetch(&key).await;
        let entry = match result {
            Ok(emotes) => {
                tracing::debug!(set = %key, count = emotes.len(), "7TV emotes loaded");
                Entry { emotes: Arc::new(emotes), fetched: Instant::now(), ok: true }
            }
            Err(e) => {
                tracing::debug!(set = %key, "7TV emotes unavailable: {e:#}");
                // Keep whatever we had before; just schedule a retry.
                let old = self.sets.read().await.get(&key).map(|e| e.emotes.clone()).unwrap_or_default();
                Entry { emotes: old, fetched: Instant::now(), ok: false }
            }
        };
        self.sets.write().await.insert(key.clone(), entry);
        self.in_flight.lock().await.remove(&key);
    }

    async fn fetch(&self, key: &str) -> anyhow::Result<EmoteMap> {
        let set = if key == GLOBAL {
            self.http.get(format!("{API}/emote-sets/global")).send().await?.error_for_status()?.json::<EmoteSet>().await?
        } else {
            let resp = self.http.get(format!("{API}/users/twitch/{key}")).send().await?;
            if resp.status() == reqwest::StatusCode::NOT_FOUND {
                // Channel has no 7TV account: a valid, empty answer.
                return Ok(EmoteMap::new());
            }
            resp.error_for_status()?.json::<User>().await?.emote_set.unwrap_or(EmoteSet { emotes: Vec::new() })
        };
        Ok(to_map(set))
    }

    /// The emotes usable in `room_id` right now (channel set overrides global).
    /// Returns `None` until something has loaded.
    pub async fn emotes_for(&self, room_id: Option<&str>) -> Option<Arc<EmoteMap>> {
        let sets = self.sets.read().await;
        let global = sets.get(GLOBAL).map(|e| e.emotes.clone());
        let channel = room_id.and_then(|r| sets.get(r)).map(|e| e.emotes.clone());
        match (global, channel) {
            (None, None) => None,
            (Some(g), None) => Some(g),
            (None, Some(c)) => Some(c),
            (Some(g), Some(c)) if c.is_empty() => Some(g),
            (Some(g), Some(c)) => {
                let mut merged = (*g).clone();
                merged.extend(c.iter().map(|(k, v)| (k.clone(), v.clone())));
                Some(Arc::new(merged))
            }
        }
    }
}

fn to_map(set: EmoteSet) -> EmoteMap {
    set.emotes
        .into_iter()
        .filter(|e| !e.name.is_empty() && !e.id.is_empty())
        .map(|e| (e.name, format!("{CDN}/{}/2x.webp", e.id)))
        .collect()
}

/// Replace whole words in text fragments that match a 7TV emote name.
/// Whitespace is preserved exactly; emote fragments are left alone.
pub fn apply(fragments: Vec<Fragment>, emotes: &EmoteMap) -> Vec<Fragment> {
    if emotes.is_empty() {
        return fragments;
    }
    let mut out = Vec::with_capacity(fragments.len());
    for f in fragments {
        let Fragment::Text { text } = f else {
            out.push(f);
            continue;
        };
        let mut buf = String::new();
        for piece in split_keep_ws(&text) {
            if let Some(url) = (!piece.trim().is_empty()).then(|| emotes.get(piece)).flatten() {
                if !buf.is_empty() {
                    out.push(Fragment::Text { text: std::mem::take(&mut buf) });
                }
                out.push(Fragment::Emote { text: piece.to_string(), url: url.clone() });
            } else {
                buf.push_str(piece);
            }
        }
        if !buf.is_empty() {
            out.push(Fragment::Text { text: buf });
        }
    }
    out
}

/// Split into alternating runs of whitespace and non-whitespace.
fn split_keep_ws(s: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0;
    let mut prev_ws: Option<bool> = None;
    for (i, c) in s.char_indices() {
        let ws = c.is_whitespace();
        if prev_ws.is_some_and(|p| p != ws) {
            parts.push(&s[start..i]);
            start = i;
        }
        prev_ws = Some(ws);
    }
    if start < s.len() {
        parts.push(&s[start..]);
    }
    parts
}

#[cfg(test)]
mod tests {
    use super::*;

    fn map() -> EmoteMap {
        [("catJAM", "u1"), ("OMEGALUL", "u2")].into_iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn replaces_words_and_keeps_spacing() {
        let out = apply(vec![Fragment::Text { text: "hi  catJAM there OMEGALUL".into() }], &map());
        assert_eq!(out.len(), 4);
        assert!(matches!(&out[0], Fragment::Text { text } if text == "hi  "));
        assert!(matches!(&out[1], Fragment::Emote { text, url } if text == "catJAM" && url == "u1"));
        assert!(matches!(&out[2], Fragment::Text { text } if text == " there "));
        assert!(matches!(&out[3], Fragment::Emote { text, .. } if text == "OMEGALUL"));
    }

    #[test]
    fn partial_words_and_case_do_not_match() {
        let out = apply(vec![Fragment::Text { text: "catJAMs catjam".into() }], &map());
        assert_eq!(out.len(), 1);
    }

    #[test]
    fn native_emotes_untouched() {
        let frags = vec![Fragment::Emote { text: "catJAM".into(), url: "twitch".into() }];
        let out = apply(frags, &map());
        assert!(matches!(&out[0], Fragment::Emote { url, .. } if url == "twitch"));
    }

    #[test]
    fn parses_v3_set() {
        let json = r#"{"id":"x","emotes":[{"id":"60ae","name":"catJAM","flags":0,"data":{"host":{"url":"//cdn.7tv.app/emote/60ae"}}}]}"#;
        let m = to_map(serde_json::from_str(json).unwrap());
        assert_eq!(m.get("catJAM").map(String::as_str), Some("https://cdn.7tv.app/emote/60ae/2x.webp"));
    }
}
