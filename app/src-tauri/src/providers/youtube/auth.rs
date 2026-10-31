//! Google / YouTube OAuth 2.0 Authorization Code + PKCE over a localhost
//! loopback (ported from the v1 Electron app). The desktop "client secret" is
//! not confidential; PKCE is the real protection.

use std::time::Duration;

use anyhow::{anyhow, bail, Context};
use base64::Engine;
use rand::RngCore;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use url::Url;

const AUTH_ENDPOINT: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
/// force-ssl = read + write, so live detection, chat read AND chat send work
/// (matches the user's existing v1 Google app).
pub const SCOPE: &str = "https://www.googleapis.com/auth/youtube.force-ssl";

const DONE_HTML: &str = r#"<!doctype html><meta charset="utf-8"><title>MultiStream — YouTube</title>
<style>body{font:15px system-ui;background:#0b0d12;color:#e8eaf0;display:flex;height:100vh;margin:0;align-items:center;justify-content:center}</style>
<p>Signed in to YouTube. You can close this tab and return to MultiStream.</p>"#;

pub struct Grant {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: i64,
}

fn b64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// Full interactive sign-in. `open` launches the browser with the consent URL.
pub async fn authorize(
    http: &reqwest::Client,
    client_id: &str,
    client_secret: &str,
    open: impl FnOnce(&str) -> anyhow::Result<()>,
) -> anyhow::Result<Grant> {
    if client_id.trim().is_empty() {
        bail!("Google OAuth Client ID is not set (Settings).");
    }
    let mut vbytes = [0u8; 64];
    rand::thread_rng().fill_bytes(&mut vbytes);
    let verifier = b64url(&vbytes);
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    let mut sbytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut sbytes);
    let state = b64url(&sbytes);

    let listener = TcpListener::bind(("127.0.0.1", 0)).await.context("could not open a loopback port")?;
    let port = listener.local_addr()?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}");

    let mut url = Url::parse(AUTH_ENDPOINT)?;
    url.query_pairs_mut()
        .append_pair("client_id", client_id.trim())
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", SCOPE)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", &state)
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent");
    open(url.as_str())?;

    let code = tokio::time::timeout(Duration::from_secs(300), async {
        loop {
            let (sock, _) = listener.accept().await?;
            if let Some(code) = handle(sock, &state).await? {
                return Ok::<String, anyhow::Error>(code);
            }
        }
    })
    .await
    .map_err(|_| anyhow!("Google sign-in timed out (5 min)."))??;

    // Exchange the code.
    let mut form = vec![
        ("client_id", client_id.trim().to_string()),
        ("code", code),
        ("code_verifier", verifier),
        ("grant_type", "authorization_code".to_string()),
        ("redirect_uri", redirect_uri),
    ];
    if !client_secret.trim().is_empty() {
        form.push(("client_secret", client_secret.trim().to_string()));
    }
    #[derive(Deserialize)]
    struct Tok {
        access_token: String,
        refresh_token: Option<String>,
        expires_in: Option<i64>,
    }
    let tok: Tok = http.post(TOKEN_ENDPOINT).form(&form).send().await?.error_for_status()?.json().await?;
    Ok(Grant { access_token: tok.access_token, refresh_token: tok.refresh_token, expires_in: tok.expires_in.unwrap_or(3600) })
}

async fn handle(mut sock: TcpStream, state: &str) -> anyhow::Result<Option<String>> {
    let mut buf = vec![0u8; 8192];
    let n = match tokio::time::timeout(Duration::from_secs(5), sock.read(&mut buf)).await {
        Ok(Ok(n)) if n > 0 => n,
        _ => return Ok(None),
    };
    let req = String::from_utf8_lossy(&buf[..n]);
    let target = req.lines().next().and_then(|l| l.split_whitespace().nth(1)).unwrap_or("/");
    let url = Url::parse(&format!("http://127.0.0.1{target}"))?;
    let q: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();

    let body = DONE_HTML;
    let resp = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = sock.write_all(resp.as_bytes()).await;
    let _ = sock.shutdown().await;

    if let Some(e) = q.get("error") {
        bail!("Google denied sign-in: {e}");
    }
    if q.get("state").map(String::as_str) != Some(state) {
        return Ok(None); // stray request; keep waiting
    }
    Ok(q.get("code").cloned())
}

/// Exchange a refresh token for a fresh access token.
pub async fn refresh(
    http: &reqwest::Client,
    client_id: &str,
    client_secret: &str,
    refresh_token: &str,
) -> anyhow::Result<(String, i64)> {
    let mut form = vec![
        ("client_id", client_id.trim().to_string()),
        ("grant_type", "refresh_token".to_string()),
        ("refresh_token", refresh_token.to_string()),
    ];
    if !client_secret.trim().is_empty() {
        form.push(("client_secret", client_secret.trim().to_string()));
    }
    #[derive(Deserialize)]
    struct Tok {
        access_token: String,
        expires_in: Option<i64>,
    }
    let tok: Tok = http.post(TOKEN_ENDPOINT).form(&form).send().await?.error_for_status()?.json().await?;
    Ok((tok.access_token, tok.expires_in.unwrap_or(3600)))
}
