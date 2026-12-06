//! User card (click a name in Twitch chat): profile, follower total, and a
//! GitHub-style activity grid built from saved past broadcasts plus the
//! channel's upcoming schedule. All official Helix endpoints, using the app's
//! normal Twitch sign-in.
//!
//! - `users?login=`                       profile
//! - `channels/followers?broadcaster_id=` `total` is returned to any signed-in
//!                                         user (the follower list itself isn't)
//! - `schedule?broadcaster_id=`           upcoming segments; 404 = no schedule
//! - `videos?user_id=&type=archive`       past broadcasts (only if the streamer
//!                                         keeps VODs; Twitch keeps 7–60 days)

use anyhow::{anyhow, bail, Context};
use serde::Serialize;
use serde_json::Value;

use super::{Twitch, Unauthorized, HELIX};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserCard {
    pub id: String,
    pub login: String,
    pub display_name: String,
    pub avatar: String,
    pub description: String,
    /// "partner" | "affiliate" | "".
    pub broadcaster_type: String,
    /// RFC 3339 account creation time.
    pub created_at: String,
    /// None when Twitch didn't return it.
    pub followers: Option<u64>,
    /// Saved past broadcasts, newest first.
    pub past: Vec<Slot>,
    /// Upcoming scheduled streams (None = the channel has no schedule).
    pub schedule: Option<Vec<Slot>>,
    /// Active schedule vacation, if any.
    pub vacation: Option<(String, String)>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Slot {
    /// RFC 3339 start.
    pub start: String,
    /// Length in seconds (past broadcasts; 0 if unknown).
    pub secs: u64,
    /// RFC 3339 end (upcoming slots only; the UI works out the length).
    pub end: Option<String>,
    pub title: String,
    pub category: Option<String>,
}

impl Twitch {
    /// One Helix GET as raw JSON. Ok(None) on 404 (e.g. no schedule).
    async fn helix_raw(&self, path: &str, query: &[(&str, String)]) -> anyhow::Result<Option<Value>> {
        let (client_id, token) = {
            let g = self.auth.read().await;
            let a = g.as_ref().ok_or_else(|| anyhow!("Connect Twitch in Settings to see user info"))?;
            (a.client_id.clone(), a.access_token.clone())
        };
        let r = self
            .http
            .get(format!("{HELIX}/{path}"))
            .header("Client-Id", client_id)
            .bearer_auth(token)
            .query(query)
            .send()
            .await
            .with_context(|| format!("Helix {path}"))?;
        match r.status() {
            reqwest::StatusCode::NOT_FOUND => Ok(None),
            reqwest::StatusCode::UNAUTHORIZED => Err(anyhow!(Unauthorized)),
            _ => Ok(Some(r.error_for_status()?.json().await?)),
        }
    }

    pub async fn user_card(&self, login: &str) -> anyhow::Result<UserCard> {
        let login = login.trim().trim_start_matches('@').to_lowercase();
        if login.is_empty() || !login.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            bail!("Not a Twitch username: {login}");
        }
        let users = self.helix_raw("users", &[("login", login.clone())]).await?.unwrap_or(Value::Null);
        let u = users["data"].get(0).ok_or_else(|| anyhow!("Twitch has no user called {login}"))?;
        let id = s(&u["id"]);

        let fq = [("broadcaster_id", id.clone()), ("first", "1".to_string())];
        let sq = [("broadcaster_id", id.clone()), ("first", "25".to_string())];
        let vq = [("user_id", id.clone()), ("type", "archive".to_string()), ("first", "100".to_string())];
        let (followers, schedule, videos) = tokio::join!(
            self.helix_raw("channels/followers", &fq),
            self.helix_raw("schedule", &sq),
            self.helix_raw("videos", &vq),
        );

        // Follower total and history are extras: a failure there still shows the card.
        let followers = match followers {
            Ok(v) => v.and_then(|v| v["total"].as_u64()),
            Err(e) => {
                tracing::warn!("user card followers for {login}: {e:#}");
                None
            }
        };

        let past = match videos {
            Ok(Some(v)) => v["data"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|x| Slot {
                            start: s(&x["created_at"]),
                            secs: parse_duration(x["duration"].as_str().unwrap_or("")),
                            end: None,
                            title: s(&x["title"]),
                            category: None,
                        })
                        .collect()
                })
                .unwrap_or_default(),
            Ok(None) => Vec::new(),
            Err(e) => {
                tracing::warn!("user card videos for {login}: {e:#}");
                Vec::new()
            }
        };

        let (schedule, vacation) = match schedule {
            Ok(Some(v)) => {
                let d = &v["data"];
                let slots = d["segments"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter(|x| x["canceled_until"].is_null())
                            .map(|x| Slot {
                                start: s(&x["start_time"]),
                                secs: 0,
                                end: x["end_time"].as_str().map(str::to_string),
                                title: s(&x["title"]),
                                category: x["category"]["name"].as_str().map(str::to_string),
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                let vac = d["vacation"]["start_time"]
                    .as_str()
                    .zip(d["vacation"]["end_time"].as_str())
                    .map(|(a, b)| (a.to_string(), b.to_string()));
                (Some(slots), vac)
            }
            Ok(None) => (None, None),
            Err(e) => {
                tracing::warn!("user card schedule for {login}: {e:#}");
                (None, None)
            }
        };

        Ok(UserCard {
            id,
            login: s(&u["login"]),
            display_name: s(&u["display_name"]),
            avatar: s(&u["profile_image_url"]),
            description: s(&u["description"]),
            broadcaster_type: s(&u["broadcaster_type"]),
            created_at: s(&u["created_at"]),
            followers,
            past,
            schedule,
            vacation,
        })
    }
}

fn s(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

/// Helix VOD durations look like "3h2m1s", "45m10s", "59s".
fn parse_duration(d: &str) -> u64 {
    let (mut total, mut n) = (0u64, 0u64);
    for c in d.chars() {
        match c {
            '0'..='9' => n = n * 10 + c.to_digit(10).unwrap_or(0) as u64,
            'h' => (total, n) = (total + n * 3600, 0),
            'm' => (total, n) = (total + n * 60, 0),
            's' => (total, n) = (total + n, 0),
            _ => n = 0,
        }
    }
    total
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn durations() {
        assert_eq!(parse_duration("3h2m1s"), 3 * 3600 + 121);
        assert_eq!(parse_duration("45m10s"), 2710);
        assert_eq!(parse_duration("59s"), 59);
        assert_eq!(parse_duration(""), 0);
    }
}
