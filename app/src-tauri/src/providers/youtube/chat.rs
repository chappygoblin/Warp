//! YouTube live chat via the official Data API (liveChatMessages). Polling,
//! so it runs only while the channel is selected/open (quota: list = 5 units,
//! insert = 20). Driven by `YouTube::run_chat`.

use std::time::Duration;

use anyhow::{anyhow, bail};
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;

use super::YouTube;
use crate::chatmsg::ChatMessage;

/// Resolve the active liveChatId for a video.
async fn live_chat_id(yt: &YouTube, token: &str, video_id: &str) -> anyhow::Result<String> {
    let v: serde_json::Value = yt
        .http
        .get("https://www.googleapis.com/youtube/v3/videos")
        .query(&[("part", "liveStreamingDetails"), ("id", video_id)])
        .bearer_auth(token)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    v["items"][0]["liveStreamingDetails"]["activeLiveChatId"]
        .as_str()
        .map(str::to_string)
        .ok_or_else(|| anyhow!("live chat is not available for this stream"))
}

fn badges(author: &serde_json::Value) -> Vec<String> {
    let mut b = Vec::new();
    if author["isChatOwner"].as_bool() == Some(true) {
        b.push("broadcaster".into());
    }
    if author["isChatModerator"].as_bool() == Some(true) {
        b.push("moderator".into());
    }
    if author["isChatSponsor"].as_bool() == Some(true) {
        b.push("subscriber".into());
    }
    b
}

impl YouTube {
    /// Full chat loop for one channel: resolve chat id, poll messages, send on
    /// request. Runs until the receiver closes (hub dropped the connection).
    pub async fn run_chat(
        &self,
        app: AppHandle,
        event: String,
        channel_id: String,
        mut rx: mpsc::UnboundedReceiver<String>,
    ) {
        let emit = |m: ChatMessage| {
            let _ = app.emit(&event, m);
        };

        let token = match self.token().await {
            Ok(t) => t,
            Err(e) => {
                emit(ChatMessage::system(format!("{e:#}")));
                return;
            }
        };
        let Some(video_id) = self.video_id(&channel_id).await else {
            emit(ChatMessage::system("This channel isn't live, so there's no chat."));
            return;
        };
        let chat_id = match live_chat_id(self, &token, &video_id).await {
            Ok(id) => id,
            Err(e) => {
                emit(ChatMessage::system(format!("{e:#}")));
                return;
            }
        };

        let mut page = String::new();
        let mut first = true;
        loop {
            // Drain any outgoing sends first.
            while let Ok(text) = rx.try_recv() {
                if let Err(e) = self.send_message(&chat_id, &text).await {
                    emit(ChatMessage::system(format!("Could not send: {e:#}")));
                }
            }

            let token = match self.token().await {
                Ok(t) => t,
                Err(e) => {
                    emit(ChatMessage::system(format!("{e:#}")));
                    return;
                }
            };
            match self.poll_once(&token, &chat_id, &page).await {
                Ok((msgs, next, wait_ms)) => {
                    page = next;
                    // Skip dumping the whole backlog on first connect.
                    let start = if first { msgs.len().saturating_sub(20) } else { 0 };
                    for m in &msgs[start..] {
                        emit(m.clone());
                    }
                    first = false;
                    // Wait for the API's suggested interval or an outgoing send.
                    let wait = Duration::from_millis(wait_ms.clamp(2000, 15000));
                    tokio::select! {
                        _ = tokio::time::sleep(wait) => {}
                        out = rx.recv() => match out {
                            Some(text) => {
                                if let Err(e) = self.send_message(&chat_id, &text).await {
                                    emit(ChatMessage::system(format!("Could not send: {e:#}")));
                                }
                            }
                            None => return,
                        }
                    }
                }
                Err(e) => {
                    emit(ChatMessage::system(format!("Chat ended or unavailable: {e:#}")));
                    return;
                }
            }
        }
    }

    async fn poll_once(&self, token: &str, chat_id: &str, page: &str) -> anyhow::Result<(Vec<ChatMessage>, String, u64)> {
        let mut q = vec![("liveChatId", chat_id.to_string()), ("part", "snippet,authorDetails".to_string()), ("maxResults", "200".to_string())];
        if !page.is_empty() {
            q.push(("pageToken", page.to_string()));
        }
        let v: serde_json::Value = self
            .http
            .get("https://www.googleapis.com/youtube/v3/liveChat/messages")
            .query(&q)
            .bearer_auth(token)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let next = v["nextPageToken"].as_str().unwrap_or("").to_string();
        let wait = v["pollingIntervalMillis"].as_u64().unwrap_or(5000);
        let mut msgs = Vec::new();
        for it in v["items"].as_array().unwrap_or(&vec![]) {
            let author = &it["authorDetails"];
            let text = it["snippet"]["displayMessage"].as_str().unwrap_or("").to_string();
            if text.is_empty() {
                continue;
            }
            msgs.push(ChatMessage::text(
                it["id"].as_str().unwrap_or("").to_string(),
                author["displayName"].as_str().unwrap_or("viewer").to_string(),
                None,
                badges(author),
                text,
            ));
        }
        Ok((msgs, next, wait))
    }

    async fn send_message(&self, chat_id: &str, text: &str) -> anyhow::Result<()> {
        let token = self.token().await?;
        let body = serde_json::json!({
            "snippet": { "liveChatId": chat_id, "type": "textMessageEvent", "textMessageDetails": { "messageText": text } }
        });
        let r = self
            .http
            .post("https://www.googleapis.com/youtube/v3/liveChat/messages")
            .query(&[("part", "snippet")])
            .bearer_auth(token)
            .json(&body)
            .send()
            .await?;
        if !r.status().is_success() {
            bail!("YouTube rejected the message ({})", r.status());
        }
        Ok(())
    }
}
