//! Twitch OAuth implicit grant via a localhost loopback (ported from v1).
//!
//! 1. Listen on 127.0.0.1:47822.
//! 2. Open the authorize URL in the user's default browser.
//! 3. Twitch redirects to http://localhost:47822/twitch/callback#access_token=...
//!    The fragment never reaches a server, so /twitch/callback serves a tiny page
//!    whose script forwards location.hash to /twitch/deliver?<params>.

use std::time::Duration;

use anyhow::{anyhow, bail, Context};
use rand::distributions::Alphanumeric;
use rand::Rng;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use url::Url;

pub const REDIRECT_PORT: u16 = 47822;
pub const REDIRECT_URI: &str = "http://localhost:47822/twitch/callback";

/// Requested up front so later phases (native chat) don't force a re-login.
pub const SCOPES: &[&str] = &["user:read:follows", "chat:read", "chat:edit", "user:read:chat", "user:write:chat"];

const CALLBACK_HTML: &str = r#"<!doctype html><html><head><meta charset="utf-8"><title>MultiStream — Twitch sign-in</title>
<style>body{font:15px system-ui;background:#0b0d12;color:#e8eaf0;display:flex;height:100vh;margin:0;align-items:center;justify-content:center}</style>
</head><body><p id="m">Finishing sign-in…</p><script>
(function(){
  var h = location.hash ? location.hash.substring(1) : location.search.substring(1);
  fetch('/twitch/deliver?' + h).then(function(){ document.getElementById('m').textContent='Signed in. You can close this tab and return to MultiStream.'; })
  .catch(function(){ document.getElementById('m').textContent='Sign-in failed. Close this tab and try again.'; });
})();
</script></body></html>"#;

pub struct Grant {
    pub access_token: String,
    pub expires_in: Option<i64>,
}

pub fn authorize_url(client_id: &str, state: &str) -> String {
    let mut u = Url::parse("https://id.twitch.tv/oauth2/authorize").expect("static url");
    u.query_pairs_mut()
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", REDIRECT_URI)
        .append_pair("response_type", "token")
        .append_pair("scope", &SCOPES.join(" "))
        .append_pair("state", state)
        .append_pair("force_verify", "true");
    u.into()
}

/// Runs the whole flow. `open` launches the browser with the authorize URL.
pub async fn implicit_grant(client_id: &str, open: impl FnOnce(&str) -> anyhow::Result<()>) -> anyhow::Result<Grant> {
    if client_id.trim().is_empty() {
        bail!("Twitch Client ID is not set (Settings).");
    }
    let listener = TcpListener::bind(("127.0.0.1", REDIRECT_PORT))
        .await
        .with_context(|| format!("port {REDIRECT_PORT} is busy — close the old MultiStream (Electron) app and retry"))?;

    let state: String = rand::thread_rng().sample_iter(&Alphanumeric).take(24).map(char::from).collect();
    open(&authorize_url(client_id.trim(), &state))?;

    tokio::time::timeout(Duration::from_secs(300), async {
        loop {
            let (sock, _) = listener.accept().await?;
            if let Some(result) = handle_conn(sock, &state).await? {
                return result;
            }
        }
    })
    .await
    .map_err(|_| anyhow!("Twitch sign-in timed out (5 min)."))?
}

/// Returns Some(result) once the token (or an error) has been delivered.
async fn handle_conn(mut sock: TcpStream, state: &str) -> anyhow::Result<Option<anyhow::Result<Grant>>> {
    let mut buf = vec![0u8; 8192];
    let n = match tokio::time::timeout(Duration::from_secs(5), sock.read(&mut buf)).await {
        Ok(Ok(n)) => n,
        _ => return Ok(None),
    };
    let req = String::from_utf8_lossy(&buf[..n]);
    let target = req.lines().next().and_then(|l| l.split_whitespace().nth(1)).unwrap_or("/");
    let url = Url::parse(&format!("http://localhost{target}"))?;

    match url.path() {
        "/twitch/callback" => {
            respond(&mut sock, "200 OK", "text/html; charset=utf-8", CALLBACK_HTML).await;
            Ok(None)
        }
        "/twitch/deliver" => {
            respond(&mut sock, "200 OK", "text/plain", "ok").await;
            let q: std::collections::HashMap<String, String> = url.query_pairs().into_owned().collect();
            if let Some(e) = q.get("error") {
                let d = q.get("error_description").cloned().unwrap_or_default();
                return Ok(Some(Err(anyhow!("Twitch denied sign-in: {e} {d}"))));
            }
            if q.get("state").map(String::as_str) != Some(state) {
                return Ok(Some(Err(anyhow!("Twitch OAuth state mismatch — try again."))));
            }
            let Some(tok) = q.get("access_token") else {
                return Ok(Some(Err(anyhow!("Twitch returned no access token."))));
            };
            Ok(Some(Ok(Grant {
                access_token: tok.clone(),
                expires_in: q.get("expires_in").and_then(|s| s.parse().ok()),
            })))
        }
        _ => {
            respond(&mut sock, "404 Not Found", "text/plain", "not found").await;
            Ok(None)
        }
    }
}

async fn respond(sock: &mut TcpStream, status: &str, ctype: &str, body: &str) {
    let msg = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}",
        body.len()
    );
    let _ = sock.write_all(msg.as_bytes()).await;
    let _ = sock.shutdown().await;
}
