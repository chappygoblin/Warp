//! Background live-detection loop. One sweep polls every connected provider,
//! then pushes a `live:update` snapshot to all windows. Failing providers keep
//! their last known live list (marked with `error`) and back off exponentially.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};

use crate::providers::ProviderId;
use crate::state::AppState;

pub const EVENT_LIVE: &str = "live:update";

pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut failures: HashMap<ProviderId, u32> = HashMap::new();
        let mut next_try: HashMap<ProviderId, Instant> = HashMap::new();
        // Keys already seen live, so we notify only on the live edge. Seeded on
        // the first successful poll so a just-started app doesn't alert on all.
        let mut seen_live: std::collections::HashSet<String> = std::collections::HashSet::new();
        let mut primed = false;
        loop {
            let st = app.state::<AppState>();
            for p in st.providers.clone() {
                let id = p.id();
                if !p.available() || p.account().await.is_none() {
                    continue;
                }
                if next_try.get(&id).is_some_and(|t| Instant::now() < *t) {
                    continue;
                }
                match p.followed_live().await {
                    Ok(live) => {
                        failures.remove(&id);
                        next_try.remove(&id);
                        crate::summary::record(&mut *st.summary.lock().await, &live);
                        notify_new_live(&app, &st, id, &live, &mut seen_live, primed).await;
                        let mut res = st.results.write().await;
                        let r = res.entry(id).or_default();
                        tracing::debug!(provider = ?id, count = live.len(), "poll ok");
                        r.live = live;
                        r.error = None;
                        r.last_ok = Some(now_ms());
                    }
                    Err(e) => {
                        let n = failures.entry(id).or_insert(0);
                        *n += 1;
                        let wait = Duration::from_secs((30u64 << (*n).min(5)).min(600));
                        next_try.insert(id, Instant::now() + wait);
                        tracing::warn!(provider = ?id, "poll failed ({n}x, retry in {wait:?}): {e:#}");
                        st.results.write().await.entry(id).or_default().error = Some(format!("{e:#}"));
                    }
                }
            }
            let snap = st.snapshot().await;
            let _ = app.emit(EVENT_LIVE, &snap);
            primed = true;

            let secs = st.settings.read().await.poll_secs.max(30);
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(secs)) => {}
                _ = st.poke.notified() => {
                    // A manual refresh should retry failing providers immediately.
                    next_try.clear();
                }
            }
        }
    });
}

/// Fire a desktop notification when a favorited channel newly goes live.
/// `seen` holds keys already known live; scoped per provider so a restream
/// re-alerts but other providers' state is untouched.
async fn notify_new_live(
    app: &AppHandle,
    st: &AppState,
    id: ProviderId,
    live: &[crate::providers::LiveStream],
    seen: &mut std::collections::HashSet<String>,
    primed: bool,
) {
    use tauri_plugin_notification::NotificationExt;
    let favorites: std::collections::HashSet<String> = st.settings.read().await.favorites.iter().cloned().collect();
    let prefix = format!("{}:", provider_name(id));
    let current: std::collections::HashSet<String> = live.iter().map(|s| format!("{}{}", prefix, s.login)).collect();

    for s in live {
        let key = format!("{}{}", prefix, s.login);
        let is_new = seen.insert(key.clone());
        if primed && is_new && favorites.contains(&key) {
            let body = if s.title.is_empty() { s.category.clone() } else { s.title.clone() };
            let _ = app.notification().builder().title(format!("{} is live", s.display_name)).body(body).show();
        }
    }
    // Drop this provider's keys that are no longer live (keep other providers').
    seen.retain(|k| !k.starts_with(&prefix) || current.contains(k));
}

fn provider_name(p: ProviderId) -> &'static str {
    match p {
        ProviderId::Twitch => "twitch",
        ProviderId::Youtube => "youtube",
        ProviderId::Kick => "kick",
    }
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
