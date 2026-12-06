//! Chat hub: keeps one IRC-on-WebSocket connection per open channel and streams
//! parsed messages to the UI as `chat:<key>` events (key = "twitch:login").
//! Both the dashboard drawer and a channel window can want the same chat, so
//! connections are reference-counted and shared.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail};
use futures_util::{SinkExt, StreamExt};
use rand::Rng;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, Mutex};
use tokio_tungstenite::tungstenite::Message as WsMessage;

use crate::providers::twitch::chat::{parse_line, ChatMessage, Line, WS_URL};
use crate::providers::ProviderId;
use crate::state::AppState;

struct Conn {
    refs: usize,
    outgoing: mpsc::UnboundedSender<String>,
    task: tauri::async_runtime::JoinHandle<()>,
}

#[derive(Default)]
pub struct ChatHub {
    conns: Mutex<HashMap<String, Conn>>,
}

fn split_key(key: &str) -> Option<(ProviderId, &str)> {
    let (p, ch) = key.split_once(':')?;
    let id = match p {
        "twitch" => ProviderId::Twitch,
        "youtube" => ProviderId::Youtube,
        "kick" => ProviderId::Kick,
        _ => return None,
    };
    Some((id, ch))
}

impl ChatHub {
    /// Add a viewer for `key`'s chat, opening the connection if needed.
    pub async fn open(&self, app: &AppHandle, key: String) -> anyhow::Result<()> {
        let (provider, channel) = split_key(&key).ok_or_else(|| anyhow!("bad channel key"))?;
        let ev = format!("chat:{key}");
        let mut conns = self.conns.lock().await;
        if let Some(c) = conns.get_mut(&key) {
            c.refs += 1;
            return Ok(());
        }

        let (tx, rx) = mpsc::unbounded_channel::<String>();
        let handle = app.clone();
        let channel = channel.to_string();
        let st = app.state::<AppState>();
        let task = match provider {
            ProviderId::Twitch => {
                let identity = st.twitch.chat_identity().await;
                tauri::async_runtime::spawn(run_connection(handle, ev, channel.to_lowercase(), identity, rx))
            }
            ProviderId::Youtube => {
                let yt = st.youtube.clone();
                tauri::async_runtime::spawn(async move { yt.run_chat(handle, ev, channel, rx).await })
            }
            ProviderId::Kick => {
                let kick = st.kick.clone();
                tauri::async_runtime::spawn(async move { kick.run_chat(handle, ev, channel, rx).await })
            }
        };
        conns.insert(key, Conn { refs: 1, outgoing: tx, task });
        Ok(())
    }

    /// Remove a viewer; tears the connection down when the last one leaves.
    pub async fn close(&self, key: &str) {
        let mut conns = self.conns.lock().await;
        if let Some(c) = conns.get_mut(key) {
            c.refs = c.refs.saturating_sub(1);
            if c.refs == 0 {
                if let Some(c) = conns.remove(key) {
                    c.task.abort();
                }
            }
        }
    }

    pub async fn send(&self, key: &str, text: &str, reply_to: Option<&str>) -> anyhow::Result<()> {
        let conns = self.conns.lock().await;
        let c = conns.get(key).ok_or_else(|| anyhow!("not connected to {key}"))?;
        let clean = text.replace(['\r', '\n'], " ");
        // Twitch wants a raw IRC line (optionally tagged as a reply via the
        // IRCv3 client tag, which must sit before the `@`-less command);
        // YouTube's loop takes the plain text.
        let payload = match split_key(key) {
            Some((ProviderId::Twitch, ch)) => match reply_to {
                Some(parent_id) => format!("@reply-parent-msg-id={parent_id} PRIVMSG #{} :{}\r\n", ch.to_lowercase(), clean),
                None => format!("PRIVMSG #{} :{}\r\n", ch.to_lowercase(), clean),
            },
            _ => clean,
        };
        c.outgoing.send(payload).map_err(|_| anyhow!("chat connection closed"))
    }
}

/// Reconnecting IRC loop for one channel. Lives until its task is aborted.
async fn run_connection(
    app: AppHandle,
    event: String,
    channel: String,
    identity: Option<(String, String)>,
    mut rx: mpsc::UnboundedReceiver<String>,
) {
    let emit = |m: ChatMessage| {
        let _ = app.emit(&event, m);
    };
    let mut backoff = 1u64;
    loop {
        match connect_once(&app, &event, &channel, &identity, &mut rx, &emit).await {
            Ok(()) => return, // outgoing channel closed -> hub dropped it
            Err(e) => {
                tracing::debug!(%channel, "chat disconnected: {e:#}");
                emit(ChatMessage::system("Reconnecting to chat…"));
                tokio::time::sleep(Duration::from_secs(backoff)).await;
                backoff = (backoff * 2).min(30);
            }
        }
    }
}

async fn connect_once(
    app: &AppHandle,
    event: &str,
    channel: &str,
    identity: &Option<(String, String)>,
    rx: &mut mpsc::UnboundedReceiver<String>,
    emit: &impl Fn(ChatMessage),
) -> anyhow::Result<()> {
    let (mut ws, _) = tokio_tungstenite::connect_async(WS_URL).await?;

    ws.send(WsMessage::text("CAP REQ :twitch.tv/tags twitch.tv/commands twitch.tv/membership")).await?;
    match identity {
        Some((login, token)) => {
            ws.send(WsMessage::text(format!("PASS oauth:{token}"))).await?;
            ws.send(WsMessage::text(format!("NICK {login}"))).await?;
        }
        None => {
            let anon = rand::thread_rng().gen_range(10_000..99_999);
            ws.send(WsMessage::text(format!("NICK justinfan{anon}"))).await?;
        }
    }
    ws.send(WsMessage::text(format!("JOIN #{channel}"))).await?;

    // Optional 7TV emotes (Settings → Twitch). Checked per message so the
    // toggle takes effect immediately, without reconnecting.
    let st = app.state::<AppState>();
    let seventv = st.seventv.clone();
    let mut room_id: Option<String> = None;
    let mut last_ensure: Option<Instant> = None;

    loop {
        tokio::select! {
            out = rx.recv() => {
                match out {
                    Some(line) => ws.send(WsMessage::text(line)).await?,
                    None => { let _ = ws.close(None).await; return Ok(()); } // hub dropped us
                }
            }
            msg = ws.next() => {
                let msg = msg.ok_or_else(|| anyhow!("socket closed"))??;
                match msg {
                    WsMessage::Text(txt) => {
                        // Chatters for @mention autocomplete, sent once per frame
                        // as `chatters:<key>` (JOINs arrive batched).
                        let mut members: Vec<String> = Vec::new();
                        for raw in txt.lines() {
                            match parse_line(raw) {
                                Line::Ping(tok) => ws.send(WsMessage::text(format!("PONG :{tok}"))).await?,
                                Line::Message(mut m) => {
                                    if st.settings.read().await.seventv_emotes {
                                        if last_ensure.map_or(true, |t| t.elapsed() > Duration::from_secs(60)) {
                                            seventv.ensure(room_id.as_deref());
                                            last_ensure = Some(Instant::now());
                                        }
                                        if let Some(map) = seventv.emotes_for(room_id.as_deref()).await {
                                            m.fragments = crate::seventv::apply(std::mem::take(&mut m.fragments), &map);
                                        }
                                    }
                                    emit(*m)
                                }
                                Line::RoomState(id) => {
                                    if room_id.as_deref() != Some(id.as_str()) {
                                        room_id = Some(id);
                                        if st.settings.read().await.seventv_emotes {
                                            seventv.ensure(room_id.as_deref());
                                            last_ensure = Some(Instant::now());
                                        }
                                    }
                                }
                                Line::Notice(n) => emit(ChatMessage::system(n)),
                                Line::Members(v) => members.extend(v.into_iter().filter(|u| !u.starts_with("justinfan"))),
                                Line::Ignore => {}
                            }
                        }
                        if !members.is_empty() {
                            let _ = app.emit(&event.replacen("chat:", "chatters:", 1), members);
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
