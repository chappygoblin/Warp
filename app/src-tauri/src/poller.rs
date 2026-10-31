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

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
