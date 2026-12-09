use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context};
use rand::distributions::Alphanumeric;
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{Mutex, RwLock};

use tauri::{AppHandle, Emitter, Manager};

use crate::secrets;
use crate::state::AppState;

pub const EXPIRED_EVENT: &str = "points:expired";
pub const KEEP_ALIVE_EVERY: Duration = Duration::from_secs(4 * 3600);
pub const BONUS_EVENT: &str = "points:bonus";
pub const BONUS_EVERY: Duration = Duration::from_secs(90);

const TV_CLIENT_ID: &str = "ue6666qo983tsx6so1t0vnawi233wa";
const SECRET_KEY: &str = "twitch-points";
const DEVICE_SCOPES: &str = "channel_read user_read";
const GQL_URL: &str = "https://gql.twitch.tv/gql";
const HASH_POINTS_CONTEXT: &str = "1530a003a7d374b0380b79db0be0534f30ff46e61cffa2bc0e2468a909fbc024";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PointsAuth {
    access_token: String,
    refresh_token: Option<String>,
    user_id: String,
    login: String,
    device_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodeView {
    pub user_code: String,
    pub verification_uri: String,
}

#[derive(Debug, Clone, Deserialize)]
struct DeviceCode {
    device_code: String,
    user_code: String,
    verification_uri: String,
    interval: Option<u64>,
    expires_in: u64,
}

#[derive(Deserialize)]
struct TokenResp {
    access_token: String,
    refresh_token: Option<String>,
}

#[derive(Deserialize)]
struct Validate {
    login: String,
    user_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reward {
    pub id: String,
    pub title: String,
    pub cost: u64,
    pub prompt: String,
    pub needs_input: bool,
    pub background_color: Option<String>,
    pub image: Option<String>,
    pub enabled: bool,
    pub paused: bool,
    pub in_stock: bool,
    pub affordable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RewardList {
    pub channel_id: String,
    pub balance: Option<u64>,
    pub rewards: Vec<Reward>,
    pub linked: bool,
}

/// One-shot view of a channel's points state, for `cargo run --bin points-diag`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BonusProbe {
    pub login: String,
    pub channel_id: Option<String>,
    pub balance: Option<u64>,
    pub available_claim: Option<String>,
    pub community_points: Value,
    pub claimed: bool,
    pub claimed_total: Option<u64>,
    pub claim_error: Option<String>,
    pub balance_after: Option<u64>,
}

fn context_request(login: &str) -> Value {
    json!({
        "operationName": "ChannelPointsContext",
        "variables": { "channelLogin": login },
        "extensions": { "persistedQuery": { "version": 1, "sha256Hash": HASH_POINTS_CONTEXT } }
    })
}

pub struct TwitchPoints {
    http: reqwest::Client,
    auth: RwLock<Option<PointsAuth>>,
    pending: Mutex<Option<(DeviceCode, Instant)>>,
    integrity: Mutex<Option<(String, Instant)>>,
    session_id: String,
    expired: Mutex<Option<String>>,
    claimed: AtomicU64,
    claimed_ids: Mutex<Vec<String>>,
    app: OnceLock<AppHandle>,
}

fn rand_lower(n: usize) -> String {
    rand::thread_rng().sample_iter(&Alphanumeric).take(n).map(char::from).collect::<String>().to_lowercase()
}

impl TwitchPoints {
    pub fn new(http: reqwest::Client) -> Self {
        let auth = secrets::load(SECRET_KEY).and_then(|s| serde_json::from_str::<PointsAuth>(&s).ok());
        if let Some(a) = &auth {
            tracing::info!(login = %a.login, "restored Twitch redemptions session");
        }
        Self {
            http,
            auth: RwLock::new(auth),
            pending: Mutex::new(None),
            integrity: Mutex::new(None),
            session_id: rand_lower(16),
            expired: Mutex::new(None),
            claimed: AtomicU64::new(0),
            claimed_ids: Mutex::new(Vec::new()),
            app: OnceLock::new(),
        }
    }

    pub async fn linked_login(&self) -> Option<String> {
        self.auth.read().await.as_ref().map(|a| a.login.clone())
    }

    pub fn set_app(&self, app: AppHandle) {
        let _ = self.app.set(app);
    }

    pub async fn expired_login(&self) -> Option<String> {
        self.expired.lock().await.clone()
    }

    async fn expire(&self) {
        let login = self.auth.read().await.as_ref().map(|a| a.login.clone()).unwrap_or_default();
        *self.pending.lock().await = None;
        *self.auth.write().await = None;
        secrets::delete(SECRET_KEY);
        tracing::info!(%login, "Twitch session ended");
        *self.expired.lock().await = Some(login.clone());
        if let Some(app) = self.app.get() {
            let _ = app.emit(EXPIRED_EVENT, login);
        }
    }

    pub async fn keep_alive(&self) {
        let Some(a) = self.auth.read().await.clone() else { return };
        let resp = self
            .http
            .get("https://id.twitch.tv/oauth2/validate")
            .header("Authorization", format!("OAuth {}", a.access_token))
            .send()
            .await;
        let needs_refresh = match resp {
            Ok(r) if r.status() == reqwest::StatusCode::UNAUTHORIZED => true,
            Ok(r) if r.status().is_success() => {
                let v: Value = r.json().await.unwrap_or(Value::Null);
                matches!(v["expires_in"].as_u64(), Some(s) if s > 0 && s < 12 * 3600)
            }
            _ => false,
        };
        if needs_refresh {
            match self.refresh().await {
                Ok(()) => tracing::info!("Twitch session renewed"),
                Err(e) => tracing::info!("Twitch session renew: {e:#}"),
            }
        }
    }


    pub async fn link_start(&self) -> anyhow::Result<DeviceCodeView> {
        let dc: DeviceCode = self
            .http
            .post("https://id.twitch.tv/oauth2/device")
            .form(&[("client_id", TV_CLIENT_ID), ("scopes", DEVICE_SCOPES)])
            .send()
            .await?
            .error_for_status()
            .context("Twitch refused the device-code request")?
            .json()
            .await?;
        let view = DeviceCodeView { user_code: dc.user_code.clone(), verification_uri: dc.verification_uri.clone() };
        tracing::info!("Twitch redemptions device code issued");
        *self.pending.lock().await = Some((dc, Instant::now()));
        Ok(view)
    }

    pub async fn link_wait(&self) -> anyhow::Result<String> {
        let (dc, started) = self.pending.lock().await.clone().ok_or_else(|| anyhow!("no link in progress"))?;
        let mut interval = Duration::from_secs(dc.interval.unwrap_or(5).max(2));
        let expires = Duration::from_secs(dc.expires_in);
        loop {
            if started.elapsed() > expires {
                *self.pending.lock().await = None;
                bail!("The activation code expired — try again.");
            }
            tokio::time::sleep(interval).await;
            let r = self
                .http
                .post("https://id.twitch.tv/oauth2/token")
                .form(&[
                    ("client_id", TV_CLIENT_ID),
                    ("device_code", dc.device_code.as_str()),
                    ("scopes", DEVICE_SCOPES),
                    ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                ])
                .send()
                .await?;
            if r.status().is_success() {
                let t: TokenResp = r.json().await?;
                let v = self.validate(&t.access_token).await?;
                let a = PointsAuth {
                    access_token: t.access_token,
                    refresh_token: t.refresh_token,
                    user_id: v.user_id,
                    login: v.login.clone(),
                    device_id: rand_lower(32),
                };
                self.save(&a);
                *self.auth.write().await = Some(a);
                *self.pending.lock().await = None;
                *self.expired.lock().await = None;
                tracing::info!(login = %v.login, "Twitch redemptions session linked");
                return Ok(v.login);
            }
            let body: Value = r.json().await.unwrap_or(Value::Null);
            match body["message"].as_str().unwrap_or("") {
                "authorization_pending" => {}
                "slow_down" => interval += Duration::from_secs(2),
                other => {
                    *self.pending.lock().await = None;
                    bail!("Twitch linking failed: {}", if other.is_empty() { "unknown error" } else { other });
                }
            }
        }
    }

    pub async fn unlink(&self) {
        *self.pending.lock().await = None;
        *self.auth.write().await = None;
        *self.expired.lock().await = None;
        secrets::delete(SECRET_KEY);
    }

    fn save(&self, a: &PointsAuth) {
        if let Ok(s) = serde_json::to_string(a) {
            if let Err(e) = secrets::store(SECRET_KEY, &s) {
                tracing::warn!("could not save Twitch redemptions token: {e:#}");
            }
        }
    }

    async fn validate(&self, token: &str) -> anyhow::Result<Validate> {
        Ok(self
            .http
            .get("https://id.twitch.tv/oauth2/validate")
            .header("Authorization", format!("OAuth {token}"))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?)
    }

    async fn refresh(&self) -> anyhow::Result<()> {
        let Some(mut a) = self.auth.read().await.clone() else { bail!("not linked") };
        let Some(rt) = a.refresh_token.clone() else {
            self.expire().await;
            bail!("Your Twitch session ended. Reconnect to keep rewards and ad-free viewing.");
        };
        let r = self
            .http
            .post("https://id.twitch.tv/oauth2/token")
            .form(&[("client_id", TV_CLIENT_ID), ("grant_type", "refresh_token"), ("refresh_token", rt.as_str())])
            .send()
            .await?;
        let status = r.status();
        if !status.is_success() {
            if status == reqwest::StatusCode::BAD_REQUEST || status == reqwest::StatusCode::UNAUTHORIZED {
                self.expire().await;
                bail!("Your Twitch session ended. Reconnect to keep rewards and ad-free viewing.");
            }
            bail!("Twitch couldn't renew the session right now ({status}); will retry");
        }
        let t: TokenResp = r.json().await?;
        a.access_token = t.access_token;
        if t.refresh_token.is_some() {
            a.refresh_token = t.refresh_token;
        }
        self.save(&a);
        *self.auth.write().await = Some(a);
        *self.integrity.lock().await = None;
        Ok(())
    }


    async fn integrity_token(&self, a: &PointsAuth) -> Option<String> {
        {
            if let Some((t, exp)) = self.integrity.lock().await.as_ref() {
                if Instant::now() < *exp {
                    return Some(t.clone());
                }
            }
        }
        let v: Value = self
            .http
            .post("https://gql.twitch.tv/integrity")
            .header("Client-Id", TV_CLIENT_ID)
            .header("Authorization", format!("OAuth {}", a.access_token))
            .header("X-Device-Id", &a.device_id)
            .header("Client-Session-Id", &self.session_id)
            .send()
            .await
            .ok()?
            .json()
            .await
            .ok()?;
        let tok = v["token"].as_str()?.to_string();
        let ttl_ms = v["expiration"].as_i64().map(|e| e - crate::poller::now_ms()).unwrap_or(600_000);
        let ttl = Duration::from_millis((ttl_ms.clamp(120_000, 3_600_000) - 60_000) as u64);
        *self.integrity.lock().await = Some((tok.clone(), Instant::now() + ttl));
        Some(tok)
    }

    async fn gql(&self, body: Value) -> anyhow::Result<Value> {
        for attempt in 0..2 {
            let a = self.auth.read().await.clone().ok_or_else(|| anyhow!("Twitch redemptions not linked"))?;
            let mut req = self
                .http
                .post(GQL_URL)
                .header("Client-Id", TV_CLIENT_ID)
                .header("Authorization", format!("OAuth {}", a.access_token))
                .header("X-Device-Id", &a.device_id)
                .header("Client-Session-Id", &self.session_id)
                .json(&body);
            if let Some(t) = self.integrity_token(&a).await {
                req = req.header("Client-Integrity", t);
            }
            let r = req.send().await.context("Twitch GQL unreachable")?;
            if r.status() == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
                self.refresh().await?;
                continue;
            }
            let v: Value = r.error_for_status()?.json().await?;
            if let Some(errs) = v["errors"].as_array().filter(|e| !e.is_empty()) {
                bail!("Twitch GQL: {}", errs[0]["message"].as_str().unwrap_or("error"));
            }
            return Ok(v);
        }
        bail!("Twitch GQL: unauthorized")
    }

    pub async fn playback_token(&self, login: &str) -> Option<(String, String)> {
        if self.auth.read().await.is_none() {
            return None;
        }
        match self.gql(super::playback::token_request(login)).await {
            Ok(v) => super::playback::token_from(&v),
            Err(e) => {
                tracing::warn!("signed-in playback token failed for {login}, using anonymous (ads): {e:#}");
                None
            }
        }
    }

    pub async fn rewards(&self, login: &str) -> anyhow::Result<RewardList> {
        let v = self.gql(context_request(login)).await?;
        let ch = &v["data"]["community"]["channel"];
        let channel_id = ch["id"].as_str().ok_or_else(|| anyhow!("no channel data for {login}"))?.to_string();
        let balance = ch["self"]["communityPoints"]["balance"].as_u64();

        let mut rewards = Vec::new();
        if let Some(arr) = ch["communityPointsSettings"]["customRewards"].as_array() {
            for r in arr {
                let cost = r["cost"].as_u64().unwrap_or(0);
                rewards.push(Reward {
                    id: r["id"].as_str().unwrap_or("").to_string(),
                    title: r["title"].as_str().unwrap_or("Reward").to_string(),
                    cost,
                    prompt: r["prompt"].as_str().unwrap_or("").to_string(),
                    needs_input: r["isUserInputRequired"].as_bool().unwrap_or(false),
                    background_color: r["backgroundColor"].as_str().map(str::to_string),
                    image: r["defaultImage"]["url4x"].as_str().or_else(|| r["image"]["url4x"].as_str()).map(str::to_string),
                    enabled: r["isEnabled"].as_bool().unwrap_or(true),
                    paused: r["isPaused"].as_bool().unwrap_or(false),
                    in_stock: r["isInStock"].as_bool().unwrap_or(true),
                    affordable: balance.map(|b| b >= cost).unwrap_or(false),
                });
            }
        }
        Ok(RewardList { channel_id, balance, rewards, linked: true })
    }

    pub async fn redeem(
        &self,
        channel_id: &str,
        reward_id: &str,
        cost: u64,
        title: &str,
        reward_prompt: &str,
        input: Option<&str>,
    ) -> anyhow::Result<()> {
        let tx = format!("{}{}", rand_lower(8), crate::poller::now_ms());
        let mutation = "mutation Redeem($input: RedeemCommunityPointsCustomRewardInput!) { redeemCommunityPointsCustomReward(input: $input) { error { code } } }";
        let mut fields = json!({
            "channelID": channel_id, "cost": cost, "prompt": reward_prompt,
            "rewardID": reward_id, "title": title, "transactionID": tx
        });
        if let Some(text) = input.map(str::trim).filter(|t| !t.is_empty()) {
            fields["textInput"] = Value::String(text.to_string());
        }
        let body = json!({ "query": mutation, "variables": { "input": fields } });
        let v = self.gql(body).await?;
        if let Some(code) = v["data"]["redeemCommunityPointsCustomReward"]["error"]["code"].as_str() {
            bail!("redemption rejected: {code}");
        }
        Ok(())
    }


    pub fn bonus_claimed(&self) -> u64 {
        self.claimed.load(Ordering::Relaxed)
    }

    async fn available_claim(&self, login: &str) -> anyhow::Result<Option<(String, String)>> {
        let v = self.gql(context_request(login)).await?;
        let ch = &v["data"]["community"]["channel"];
        let Some(channel_id) = ch["id"].as_str() else { return Ok(None) };
        Ok(ch["self"]["communityPoints"]["availableClaim"]["id"]
            .as_str()
            .map(|claim| (channel_id.to_string(), claim.to_string())))
    }

    /// Claim one chest and bump the session counter. Shared by the sweep and the
    /// diagnostic so the counter and the dedupe list are exercised identically.
    async fn claim_and_count(&self, channel_id: &str, claim_id: &str) -> anyhow::Result<u64> {
        self.claim_bonus(channel_id, claim_id).await?;
        let total = self.claimed.fetch_add(1, Ordering::Relaxed) + 1;
        let mut ids = self.claimed_ids.lock().await;
        ids.push(claim_id.to_string());
        if ids.len() > 64 {
            ids.remove(0);
        }
        Ok(total)
    }

    /// Prints everything the sweep decides on, for one channel, without waiting
    /// for a chest to appear. Read-only unless `claim` is set.
    pub async fn probe_bonus(&self, login: &str, claim: bool) -> anyhow::Result<BonusProbe> {
        let v = self.gql(context_request(login)).await?;
        let ch = &v["data"]["community"]["channel"];
        let channel_id = ch["id"].as_str().map(str::to_string);
        let points = ch["self"]["communityPoints"].clone();
        let available = points["availableClaim"]["id"].as_str().map(str::to_string);
        let mut out = BonusProbe {
            login: login.to_string(),
            channel_id: channel_id.clone(),
            balance: points["balance"].as_u64(),
            available_claim: available.clone(),
            community_points: points,
            claimed: false,
            claimed_total: None,
            claim_error: None,
            balance_after: None,
        };
        if !claim {
            return Ok(out);
        }
        let (Some(claim_id), Some(cid)) = (available, channel_id) else {
            out.claim_error = Some("Twitch is not offering a chest for this channel".into());
            return Ok(out);
        };
        match self.claim_and_count(&cid, &claim_id).await {
            Ok(total) => {
                out.claimed = true;
                out.claimed_total = Some(total);
                let v = self.gql(context_request(login)).await?;
                out.balance_after = v["data"]["community"]["channel"]["self"]["communityPoints"]["balance"].as_u64();
            }
            Err(e) => out.claim_error = Some(format!("{e:#}")),
        }
        Ok(out)
    }

    async fn claim_bonus(&self, channel_id: &str, claim_id: &str) -> anyhow::Result<()> {
        let mutation = "mutation ClaimCommunityPoints($input: ClaimCommunityPointsInput!) { claimCommunityPoints(input: $input) { error { code } } }";
        let body = json!({
            "query": mutation,
            "variables": { "input": { "channelID": channel_id, "claimID": claim_id } }
        });
        let v = self.gql(body).await?;
        if let Some(code) = v["data"]["claimCommunityPoints"]["error"]["code"].as_str() {
            bail!("bonus claim rejected: {code}");
        }
        Ok(())
    }

    async fn sweep_bonus(&self, live: &[String], app: &AppHandle) {
        if self.auth.read().await.is_none() {
            tracing::debug!("bonus sweep skipped: rewards are not linked");
            return;
        }
        let mut offered = 0usize;
        let mut errors = 0usize;
        for (i, login) in live.iter().enumerate() {
            if i > 0 {
                tokio::time::sleep(Duration::from_millis(400)).await;
            }
            let (channel_id, claim_id) = match self.available_claim(login).await {
                Ok(Some(c)) => {
                    offered += 1;
                    c
                }
                Ok(None) => continue,
                Err(e) => {
                    errors += 1;
                    tracing::debug!("bonus check failed for {login}: {e:#}");
                    continue;
                }
            };
            if self.claimed_ids.lock().await.iter().any(|id| id == &claim_id) {
                continue;
            }
            match self.claim_and_count(&channel_id, &claim_id).await {
                Ok(total) => {
                    tracing::info!(channel = %login, total, "claimed a channel-points bonus");
                    let _ = app.emit(BONUS_EVENT, total);
                }
                Err(e) => tracing::debug!("bonus claim failed for {login}: {e:#}"),
            }
        }
        // Without this the sweep is silent when Twitch never offers a chest,
        // which reads exactly like a broken feature.
        tracing::debug!(live = live.len(), offered, errors, "bonus sweep");
    }
}

pub fn spawn_bonus(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            {
                let st = app.state::<AppState>();
                if st.settings.read().await.auto_claim_bonus {
                    let live: Vec<String> = {
                        let results = st.results.read().await;
                        results
                            .get(&crate::providers::ProviderId::Twitch)
                            .map(|r| r.live.iter().map(|s| s.login.clone()).collect())
                            .unwrap_or_default()
                    };
                    if !live.is_empty() {
                        st.twitch.points.sweep_bonus(&live, &app).await;
                    }
                }
            }
            tokio::time::sleep(BONUS_EVERY).await;
        }
    });
}
