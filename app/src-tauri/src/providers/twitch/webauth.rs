//! Optional twitch.tv **web** session used only to request playback tokens, so
//! Twitch applies the user's subscriber / Turbo ad-free benefits. UNOFFICIAL —
//! same accepted risk as native playback (see playback.rs).
//!
//! Why a separate credential: the redemptions session (points.rs) signs in as
//! Twitch's TV client. Twitch accepts that for playback (the token carries the
//! user_id) but does not apply sub benefits to it — logged 2026-11-02 on a
//! subscribed channel: user_id set, subscriber=false, show_ads=true. The web
//! `auth-token` cookie used with the web client id is what streamlink documents
//! for ad-free sub playback.
//!
//! The token is a full twitch.tv session: kept only in Windows Credential
//! Manager, never logged, sent only to gql.twitch.tv and id.twitch.tv.
//!
//! `login_via_window` is this project's one explicit, narrow exception to
//! CLAUDE.md's "no iframes / embeds / third-party pages in the UI, ever":
//! the `auth-token` cookie is httpOnly, so there is no way for a page script
//! (ours or a bookmarklet) to ever read it — the only access point is the
//! browser engine's own cookie store, after a real twitch.tv sign-in. The
//! window it opens carries no app capability (see capabilities/default.json;
//! its label matches none of the configured window patterns, so it has zero
//! IPC access), is restricted to twitch.tv hosts via `on_navigation`, and is
//! closed as soon as the cookie is captured or the user closes it.
//!
//! Federated sign-in (Google / Amazon / Apple) on Twitch's login page opens
//! a `window.open()` popup; left unhandled, that popup never appears and the
//! page just sits there waiting forever (its buttons greyed out) — logged
//! 2026-11-10. `on_new_window` below allows that popup, but only to those
//! three federation partners (plus twitch.tv itself for the callback), built
//! with the SAME WebView2 environment as the login window (required for the
//! popup's `window.opener` relationship and shared cookie jar to work at
//! all) and with its own `on_navigation` restricting it the same way.

use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context};
use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio::sync::{oneshot, RwLock};
use url::Url;

use crate::secrets;

const SECRET_KEY: &str = "twitch-web";
const GQL_URL: &str = "https://gql.twitch.tv/gql";
const LOGIN_WINDOW_LABEL: &str = "twitch-web-login";
const FEDERATION_POPUP_LABEL: &str = "twitch-web-login-popup";
/// Identity providers Twitch's own login page federates to.
const FEDERATION_HOSTS: &[&str] = &["google.com", "amazon.com", "apple.com"];

fn is_twitch_host(host: &str) -> bool {
    host == "twitch.tv" || host.ends_with(".twitch.tv")
}

fn is_federation_host(host: &str) -> bool {
    is_twitch_host(host) || FEDERATION_HOSTS.iter().any(|base| host == *base || host.ends_with(&format!(".{base}")))
}

#[derive(Clone)]
struct WebAuth {
    token: String,
    login: String,
}

pub struct TwitchWeb {
    http: reqwest::Client,
    auth: RwLock<Option<WebAuth>>,
    /// Set when Twitch rejected the saved token; the UI shows "reconnect".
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

    /// (login, rejected) for the Settings row; None when nothing is saved.
    pub async fn status(&self) -> Option<(String, bool)> {
        let login = self.auth.read().await.as_ref()?.login.clone();
        Some((login, *self.rejected.read().await))
    }

    /// Validate a pasted auth-token and save it. Returns the login.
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

    /// Opens an isolated sign-in window at twitch.tv/login, waits for the
    /// user to finish signing in there, reads the resulting `auth-token`
    /// cookie straight from the browser engine's cookie store, and validates
    /// + saves it exactly like `set` would. See the module doc for why this
    /// window exists at all.
    pub async fn login_via_window(&self, app: &AppHandle) -> anyhow::Result<String> {
        if app.get_webview_window(LOGIN_WINDOW_LABEL).is_some() {
            bail!("A Twitch sign-in window is already open");
        }
        let app_for_popup = app.clone();
        let win = WebviewWindowBuilder::new(app, LOGIN_WINDOW_LABEL, WebviewUrl::External(Url::parse("https://www.twitch.tv/login")?))
            .title("Sign in to Twitch")
            .inner_size(460.0, 760.0)
            .min_inner_size(360.0, 480.0)
            .on_navigation(|url| url.host_str().is_some_and(is_twitch_host))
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

        let result = tokio::select! {
            r = self.poll_for_token(&win) => r,
            _ = closed_rx => Err(anyhow!("Sign-in window was closed before finishing")),
        };
        let _ = win.close(); // no-op if the user already closed it
        result
    }

    /// Checks the window's cookie jar every second for up to 10 minutes.
    async fn poll_for_token(&self, win: &tauri::WebviewWindow) -> anyhow::Result<String> {
        let deadline = Instant::now() + Duration::from_secs(10 * 60);
        let url = Url::parse("https://www.twitch.tv").expect("static URL");
        loop {
            if Instant::now() > deadline {
                bail!("Timed out waiting for Twitch sign-in");
            }
            let cookies = win.cookies_for_url(url.clone()).context("couldn't read the sign-in window's cookies")?;
            if let Some(c) = cookies.iter().find(|c| c.name() == "auth-token") {
                let token = c.value().to_string();
                return self.set(&token).await;
            }
            tokio::time::sleep(Duration::from_millis(900)).await;
        }
    }

    /// The raw GQL response for a playback token requested as the web user.
    /// None when nothing is saved; Err when Twitch refused it.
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
