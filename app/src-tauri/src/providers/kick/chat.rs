//! Kick chat (read-only) over Pusher WebSocket. Sending needs Kick OAuth,
//! which isn't wired yet, so the send box is disabled for Kick in the UI.

use std::time::Duration;

use anyhow::{anyhow, bail};
use futures_util::{SinkExt, StreamExt};
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message as WsMessage;

use super::Kick;
use crate::chatmsg::{ChatMessage, Fragment};

const PUSHER_URL: &str =
    "wss://ws-us2.pusher.com/app/32cbd69e4b950bf97679?protocol=7&client=js&version=8.4.0&flash=false";
const EMOTE_CDN: &str = "https://files.kick.com/emotes";

impl Kick {
    pub async fn run_chat(
        &self,
        app: AppHandle,
        event: String,
        slug: String,
        mut rx: mpsc::UnboundedReceiver<String>,
    ) {
        let emit = |m: ChatMessage| {
            let _ = app.emit(&event, m);
        };
        let chatroom_id = match self.chatroom_id(&slug).await {
            Ok(id) => id,
            Err(e) => {
                emit(ChatMessage::system(format!("{e:#}")));
                return;
            }
        };
        let mut warned_send = false;
        let mut backoff = 1u64;
        loop {
            match connect_once(chatroom_id, &mut rx, &emit, &mut warned_send).await {
                Ok(()) => return, // hub dropped us
                Err(e) => {
                    tracing::debug!(%slug, "kick chat disconnected: {e:#}");
                    emit(ChatMessage::system("Reconnecting to Kick chat…"));
                    tokio::time::sleep(Duration::from_secs(backoff)).await;
                    backoff = (backoff * 2).min(30);
                }
            }
        }
    }
}

async fn connect_once(
    chatroom_id: u64,
    rx: &mut mpsc::UnboundedReceiver<String>,
    emit: &impl Fn(ChatMessage),
    warned_send: &mut bool,
) -> anyhow::Result<()> {
    let (mut ws, _) = tokio_tungstenite::connect_async(PUSHER_URL).await?;
    let sub = serde_json::json!({
        "event": "pusher:subscribe",
        "data": { "auth": "", "channel": format!("chatrooms.{chatroom_id}.v2") }
    });
    ws.send(WsMessage::text(sub.to_string())).await?;

    loop {
        tokio::select! {
            out = rx.recv() => match out {
                Some(_) => {
                    if !*warned_send {
                        *warned_send = true;
                        emit(ChatMessage::system("Sending to Kick chat isn't supported yet."));
                    }
                }
                None => { let _ = ws.close(None).await; return Ok(()); }
            },
            msg = ws.next() => {
                let msg = msg.ok_or_else(|| anyhow!("socket closed"))??;
                match msg {
                    WsMessage::Text(txt) => {
                        if let Some(m) = parse_event(&txt) {
                            emit(m);
                        } else if is_ping(&txt) {
                            ws.send(WsMessage::text("{\"event\":\"pusher:pong\",\"data\":{}}")).await?;
                        }
                    }
                    WsMessage::Ping(p) => ws.send(WsMessage::Pong(p)).await?,
                    WsMessage::Close(_) => bail!("server closed"),
                    _ => {}
                }
            }
        }
    }
}

fn is_ping(txt: &str) -> bool {
    serde_json::from_str::<Value>(txt).ok().and_then(|v| v["event"].as_str().map(|e| e == "pusher:ping")).unwrap_or(false)
}

/// Parse a Pusher frame into a chat message, if it is a ChatMessageEvent.
fn parse_event(txt: &str) -> Option<ChatMessage> {
    let v: Value = serde_json::from_str(txt).ok()?;
    if v["event"].as_str()? != "App\\Events\\ChatMessageEvent" {
        return None;
    }
    // `data` is a JSON-encoded string.
    let inner: Value = serde_json::from_str(v["data"].as_str()?).ok()?;
    let content = inner["content"].as_str().unwrap_or("").to_string();
    let sender = &inner["sender"];
    let name = sender["username"].as_str().unwrap_or("viewer").to_string();
    let color = sender["identity"]["color"].as_str().filter(|c| !c.is_empty()).map(str::to_string);
    let badges = sender["identity"]["badges"]
        .as_array()
        .map(|a| a.iter().filter_map(|b| b["type"].as_str().map(normalise_badge)).collect())
        .unwrap_or_default();
    Some(ChatMessage {
        id: inner["id"].as_str().map(str::to_string).unwrap_or_else(|| format!("k-{}", crate::poller::now_ms())),
        login: name.clone(),
        display_name: name,
        color,
        badges,
        fragments: parse_fragments(&content),
        system: false,
        ts: crate::poller::now_ms(),
        reply_parent_msg_id: None,
        reply_parent_user_login: None,
        reply_parent_display_name: None,
        reply_parent_msg_body: None,
    })
}

fn normalise_badge(t: &str) -> String {
    match t {
        "broadcaster" => "broadcaster",
        "moderator" => "moderator",
        "subscriber" | "founder" => "subscriber",
        "vip" => "vip",
        other => other,
    }
    .to_string()
}

/// Kick embeds emotes as `[emote:<id>:<name>]` tokens inside the message text.
fn parse_fragments(content: &str) -> Vec<Fragment> {
    let mut out = Vec::new();
    let mut rest = content;
    while let Some(start) = rest.find("[emote:") {
        if start > 0 {
            out.push(Fragment::Text { text: rest[..start].to_string() });
        }
        let after = &rest[start + 7..];
        if let Some(end) = after.find(']') {
            let token = &after[..end]; // "<id>:<name>"
            if let Some((id, name)) = token.split_once(':') {
                out.push(Fragment::Emote { text: name.to_string(), url: format!("{EMOTE_CDN}/{id}/fullsize") });
            }
            rest = &after[end + 1..];
        } else {
            out.push(Fragment::Text { text: rest[start..].to_string() });
            rest = "";
            break;
        }
    }
    if !rest.is_empty() {
        out.push(Fragment::Text { text: rest.to_string() });
    }
    if out.is_empty() {
        out.push(Fragment::Text { text: String::new() });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_chat_message_event() {
        let data = r##"{"id":"abc","content":"hi [emote:42:Kappa] there","sender":{"username":"Bob","identity":{"color":"#ff0000","badges":[{"type":"moderator","text":"Mod"}]}}}"##;
        let frame = serde_json::json!({ "event": "App\\Events\\ChatMessageEvent", "data": data }).to_string();
        let m = parse_event(&frame).expect("message");
        assert_eq!(m.display_name, "Bob");
        assert_eq!(m.color.as_deref(), Some("#ff0000"));
        assert_eq!(m.badges, vec!["moderator"]);
        assert_eq!(m.fragments.len(), 3);
        assert!(matches!(&m.fragments[1], Fragment::Emote { text, url } if text == "Kappa" && url.contains("/42/")));
    }

    #[test]
    fn ignores_non_chat_events() {
        let frame = r#"{"event":"pusher:ping","data":{}}"#;
        assert!(parse_event(frame).is_none());
        assert!(is_ping(frame));
    }
}
