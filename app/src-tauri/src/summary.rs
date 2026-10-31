//! Per-channel stream history for the summary panel (spec §3.8, local stats).
//! Fed from each live-poll sweep. Viewer samples, title/category changes and
//! start time; the "chat pulse" is computed in the UI from the live chat feed.

use std::collections::HashMap;

use serde::Serialize;

const MAX_SAMPLES: usize = 240; // ~6h at a 90s poll
const MAX_CHANGES: usize = 40;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub t: i64,
    pub v: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub t: i64,
    pub text: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    pub title: String,
    pub category: String,
    pub started_at: String,
    pub viewers: u64,
    pub viewer_samples: Vec<Sample>,
    pub title_history: Vec<Change>,
    pub category_history: Vec<Change>,
    /// Unix ms when we first saw this stream live this session.
    pub first_seen: i64,
    #[serde(skip)]
    updated: i64,
}

impl History {
    fn note(&mut self, now: i64, title: &str, category: &str, viewers: u64, started_at: &str) {
        if self.first_seen == 0 {
            self.first_seen = now;
        }
        if self.title_history.last().map(|c| c.text.as_str()) != Some(title) && !title.is_empty() {
            push_capped(&mut self.title_history, Change { t: now, text: title.to_string() }, MAX_CHANGES);
        }
        if self.category_history.last().map(|c| c.text.as_str()) != Some(category) && !category.is_empty() {
            push_capped(&mut self.category_history, Change { t: now, text: category.to_string() }, MAX_CHANGES);
        }
        // One viewer sample per ~minute.
        if self.viewer_samples.last().map(|s| now - s.t >= 55_000).unwrap_or(true) {
            push_capped(&mut self.viewer_samples, Sample { t: now, v: viewers }, MAX_SAMPLES);
        }
        self.title = title.to_string();
        self.category = category.to_string();
        self.viewers = viewers;
        self.started_at = started_at.to_string();
        self.updated = now;
    }
}

fn push_capped<T>(v: &mut Vec<T>, item: T, max: usize) {
    v.push(item);
    if v.len() > max {
        let drop = v.len() - max;
        v.drain(0..drop);
    }
}

/// Fold one poll sweep's live list into the history map and drop channels that
/// are no longer live.
pub fn record(map: &mut HashMap<String, History>, live: &[crate::providers::LiveStream]) {
    let now = crate::poller::now_ms();
    for s in live {
        let key = format!("{}:{}", provider_key(s.provider), s.login);
        map.entry(key).or_default().note(now, &s.title, &s.category, s.viewers, &s.started_at);
    }
    // Drop channels not updated in the last 30 min (ended / unfollowed).
    map.retain(|_, h| now - h.updated < 1_800_000);
}

fn provider_key(p: crate::providers::ProviderId) -> &'static str {
    use crate::providers::ProviderId::*;
    match p {
        Twitch => "twitch",
        Youtube => "youtube",
        Kick => "kick",
    }
}
