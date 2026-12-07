use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context};
use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio::sync::{oneshot, RwLock};
use url::Url;

use super::auth;
use crate::secrets;

const SECRET_KEY: &str = "twitch-web";
const GQL_URL: &str = "https://gql.twitch.tv/gql";
const LOGIN_WINDOW_LABEL: &str = "twitch-web-login";
const FEDERATION_POPUP_LABEL: &str = "twitch-web-login-popup";
const FEDERATION_HOSTS: &[&str] = &["google.com", "amazon.com", "apple.com"];

fn is_twitch_host(host: &str) -> bool {
    host == "twitch.tv" || host.ends_with(".twitch.tv")
}

fn is_federation_host(host: &str) -> bool {
    is_twitch_host(host) || FEDERATION_HOSTS.iter().any(|base| host == *base || host.ends_with(&format!(".{base}")))
}

fn is_loopback_callback(url: &Url) -> bool {
    url.scheme() == "http"
        && url.host_str() == Some("localhost")
        && url.port_or_known_default() == Some(auth::REDIRECT_PORT)
        && matches!(url.path(), "/twitch/callback" | "/twitch/deliver")
}

fn is_sign_in_nav(url: &Url) -> bool {
    url.host_str().is_some_and(is_twitch_host) || is_loopback_callback(url)
}

#[derive(Clone)]
struct WebAuth {
    token: String,
    login: String,
}

pub struct TwitchWeb {
    http: reqwest::Client,
    auth: RwLock<Option<WebAuth>>,
    rejected: RwLock<bool>,
}

impl TwitchWeb {
    pub fn new(http: reqwest::Client) -> Self {
        let auth = secrets::load(SECRET_KEY).and_then(|s| {
            let (login, token) = s.split_once('\n')?;
            Some(WebAuth { token: token.to_string(), login: login.to_string() })
        });
        if let Some(a) = &auth {
            tracing::info!(login = %a.login, "restored Twitch ad-free (web) session");
        }
        Self { http, auth: RwLock::new(auth), rejected: RwLock::new(false) }
    }

    pub async fn status(&self) -> Option<(String, bool)> {
        let login = self.auth.read().await.as_ref()?.login.clone();
        Some((login, *self.rejected.read().await))
    }

    pub async fn set(&self, raw: &str) -> anyhow::Result<String> {
        let token = raw.trim().trim_start_matches("OAuth ").trim_matches('"').trim().to_string();
        if token.len() < 20 || token.contains(char::is_whitespace) {
            bail!("That doesn't look like an auth-token value.");
        }
        let r = self
            .http
            .get("https://id.twitch.tv/oauth2/validate")
            .header("Authorization", format!("OAuth {token}"))
            .send()
            .await
            .context("Couldn't reach Twitch")?;
        if !r.status().is_success() {
            bail!("Twitch rejected that token ({}). Copy it again from twitch.tv.", r.status());
        }
        let v: Value = r.json().await?;
        let login = v["login"].as_str().ok_or_else(|| anyhow!("Twitch didn't return a login"))?.to_string();
        secrets::store(SECRET_KEY, &format!("{login}\n{token}"))?;
        *self.auth.write().await = Some(WebAuth { token, login: login.clone() });
        *self.rejected.write().await = false;
        tracing::info!(%login, "Twitch ad-free (web) session saved");
        Ok(login)
    }

    pub async fn clear(&self) {
        *self.auth.write().await = None;
        *self.rejected.write().await = false;
        secrets::delete(SECRET_KEY);
    }

    fn open_sign_in_window(app: &AppHandle, url: Url) -> anyhow::Result<(tauri::WebviewWindow, oneshot::Receiver<()>)> {
        if app.get_webview_window(LOGIN_WINDOW_LABEL).is_some() {
            bail!("A Twitch sign-in window is already open");
        }
        let app_for_popup = app.clone();
        let win = WebviewWindowBuilder::new(app, LOGIN_WINDOW_LABEL, WebviewUrl::External(url))
            .title("Sign in to Twitch")
            .inner_size(460.0, 760.0)
            .min_inner_size(360.0, 480.0)
            .on_navigation(is_sign_in_nav)
            .on_new_window(move |url, features| {
                let allowed = url.host_str().is_some_and(is_federation_host);
                if !allowed {
                    tracing::warn!(%url, "Twitch sign-in window: denied an unexpected popup");
                    return tauri::webview::NewWindowResponse::Deny;
                }
                if let Some(existing) = app_for_popup.get_webview_window(FEDERATION_POPUP_LABEL) {
                    let _ = existing.close();
                }
                let popup = WebviewWindowBuilder::new(&app_for_popup, FEDERATION_POPUP_LABEL, WebviewUrl::External(url.clone()))
                    .title("Sign in")
                    .inner_size(480.0, 700.0)
                    .with_environment(features.opener().environment.clone())
                    .on_navigation(|u| u.host_str().is_some_and(is_federation_host))
                    .build();
                match popup {
                    Ok(window) => tauri::webview::NewWindowResponse::Create { window },
                    Err(e) => {
                        tracing::warn!("couldn't open the federation sign-in popup: {e:#}");
                        tauri::webview::NewWindowResponse::Deny
                    }
                }
            })
            .build()
            .context("couldn't open the Twitch sign-in window")?;

        let (closed_tx, closed_rx) = oneshot::channel::<()>();
        let closed_tx = Arc::new(StdMutex::new(Some(closed_tx)));
        win.on_window_event(move |ev| {
            if matches!(ev, WindowEvent::Destroyed) {
                if let Some(tx) = closed_tx.lock().unwrap().take() {
                    let _ = tx.send(());
                }
            }
        });
        Ok((win, closed_rx))
    }

    pub async fn login_via_window(&self, app: &AppHandle) -> anyhow::Result<String> {
        let (win, closed_rx) = Self::open_sign_in_window(app, Url::parse("https://www.twitch.tv/login")?)?;
        let result = tokio::select! {
            r = self.poll_for_token(&win) => r,
            _ = closed_rx => Err(anyhow!("Sign-in window was closed before finishing")),
        };
        let _ = win.close();
        result
    }

    pub async fn oauth_login_via_window(&self, app: &AppHandle, client_id: &str) -> anyhow::Result<auth::Grant> {
        let (pending, url) = auth::begin(client_id).await?;
        let (win, closed_rx) = Self::open_sign_in_window(app, Url::parse(&url)?)?;
        let grant = tokio::select! {
            r = pending.wait() => r,
            _ = closed_rx => Err(anyhow!("Sign-in window was closed before finishing")),
        };
        if grant.is_ok() {
            match self.capture_session(&win).await {
                Ok(login) => tracing::info!(%login, "ad-free session captured during sign-in"),
                Err(e) => tracing::warn!("signed in, but couldn't capture the ad-free session: {e:#}"),
            }
        }
        let _ = win.close();
        grant
    }

    async fn capture_session(&self, win: &tauri::WebviewWindow) -> anyhow::Result<String> {
        let token = self.read_auth_token(win, Duration::from_secs(15)).await?;
        self.set(&token).await
    }

    async fn poll_for_token(&self, win: &tauri::WebviewWindow) -> anyhow::Result<String> {
        let token = self.read_auth_token(win, Duration::from_secs(10 * 60)).await?;
        self.set(&token).await
    }

    async fn read_auth_token(&self, win: &tauri::WebviewWindow, timeout: Duration) -> anyhow::Result<String> {
        let deadline = Instant::now() + timeout;
        let url = Url::parse("https://www.twitch.tv").expect("static URL");
        loop {
            let cookies = win.cookies_for_url(url.clone()).context("couldn't read the sign-in window's cookies")?;
            if let Some(c) = cookies.iter().find(|c| c.name() == "auth-token") {
                return Ok(c.value().to_string());
            }
            if Instant::now() > deadline {
                bail!("Timed out waiting for Twitch sign-in");
            }
            tokio::time::sleep(Duration::from_millis(900)).await;
        }
    }

    pub async fn playback_token(&self, body: &Value) -> Option<anyhow::Result<Value>> {
        let a = self.auth.read().await.clone()?;
        Some(self.request(&a, body).await)
    }

    async fn request(&self, a: &WebAuth, body: &Value) -> anyhow::Result<Value> {
        let r = self
            .http
            .post(GQL_URL)
            .header("Client-ID", super::playback::WEB_CLIENT_ID)
            .header("Authorization", format!("OAuth {}", a.token))
            .json(body)
            .send()
            .await
            .context("Twitch GQL unreachable")?;
        if r.status() == reqwest::StatusCode::UNAUTHORIZED {
            *self.rejected.write().await = true;
            bail!("web session rejected (401) — log in to twitch.tv and paste a fresh auth-token");
        }
        let v: Value = r.error_for_status()?.json().await?;
        if let Some(errs) = v["errors"].as_array().filter(|e| !e.is_empty()) {
            bail!("Twitch GQL: {}", errs[0]["message"].as_str().unwrap_or("error"));
        }
        *self.rejected.write().await = false;
        Ok(v)
    }
}
