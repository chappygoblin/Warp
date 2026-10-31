//! Normalised chat message shared by every provider's chat source (Twitch IRC,
//! YouTube liveChat polling, Kick Pusher). The UI renders these directly.

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Fragment {
    Text { text: String },
    Emote { text: String, url: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub login: String,
    pub display_name: String,
    pub color: Option<String>,
    pub badges: Vec<String>,
    pub fragments: Vec<Fragment>,
    /// System line (notice, connection state) rather than a user message.
    pub system: bool,
    pub ts: i64,
}

impl ChatMessage {
    pub fn system(text: impl Into<String>) -> Self {
        Self {
            id: format!("sys-{}", crate::poller::now_ms()),
            login: String::new(),
            display_name: String::new(),
            color: None,
            badges: Vec::new(),
            fragments: vec![Fragment::Text { text: text.into() }],
            system: true,
            ts: crate::poller::now_ms(),
        }
    }

    /// A plain user message with a single text fragment (used by pollers that
    /// don't parse rich emotes).
    pub fn text(id: String, display_name: String, color: Option<String>, badges: Vec<String>, body: String) -> Self {
        Self { id, login: display_name.clone(), display_name, color, badges, fragments: vec![Fragment::Text { text: body }], system: false, ts: crate::poller::now_ms() }
    }
}
