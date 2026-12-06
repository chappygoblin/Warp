//! Twitch chat over IRC-on-WebSocket (official: wss://irc-ws.chat.twitch.tv).
//! Read works anonymously; sending needs the user's token (we hold chat scopes
//! from the Phase-1 login). We parse IRC tags into a normalised `ChatMessage`
//! with inline emote fragments, so the UI renders chat itself — no embed.

pub use crate::chatmsg::{ChatMessage, Fragment};

pub const WS_URL: &str = "wss://irc-ws.chat.twitch.tv:443";
const EMOTE_CDN: &str = "https://static-cdn.jtvnw.net/emoticons/v2";

/// What one parsed IRC line asks the connection to do.
pub enum Line {
    /// Reply with `PONG :<token>`.
    Ping(String),
    Message(Box<ChatMessage>),
    /// A NOTICE (e.g. auth failure) surfaced to the user.
    Notice(String),
    /// ROOMSTATE after JOIN: carries the channel's Twitch user id (`room-id`).
    RoomState(String),
    /// Logins present in the channel (membership cap: the NAMES list on join,
    /// then JOIN lines). Twitch only sends these for channels under ~1,000
    /// chatters; bigger channels list moderators only.
    Members(Vec<String>),
    Ignore,
}

pub fn parse_line(raw: &str) -> Line {
    let raw = raw.trim_end_matches(['\r', '\n']);
    if raw.is_empty() {
        return Line::Ignore;
    }
    if let Some(token) = raw.strip_prefix("PING ") {
        return Line::Ping(token.trim_start_matches(':').to_string());
    }

    let (tags, rest) = if let Some(r) = raw.strip_prefix('@') {
        match r.split_once(' ') {
            Some((t, rest)) => (parse_tags(t), rest),
            None => (Default::default(), r),
        }
    } else {
        (std::collections::HashMap::new(), raw)
    };

    // rest = [":"prefix SP] command params
    let (prefix, rest) = if let Some(r) = rest.strip_prefix(':') {
        match r.split_once(' ') {
            Some((p, rest)) => (Some(p), rest),
            None => (Some(r), ""),
        }
    } else {
        (None, rest)
    };

    let mut parts = rest.splitn(2, ' ');
    let command = parts.next().unwrap_or("");
    let args = parts.next().unwrap_or("");

    match command {
        "PRIVMSG" => parse_privmsg(&tags, prefix, args).map(|m| Line::Message(Box::new(m))).unwrap_or(Line::Ignore),
        "ROOMSTATE" => match tags.get("room-id") {
            Some(id) if !id.is_empty() => Line::RoomState(id.clone()),
            _ => Line::Ignore,
        },
        // :me.tmi.twitch.tv 353 me = #chan :a b c
        "353" => {
            let names = args.split_once(" :").map(|(_, n)| n).unwrap_or("");
            Line::Members(names.split_whitespace().map(|n| n.to_lowercase()).collect())
        }
        // :user!user@user.tmi.twitch.tv JOIN #chan
        "JOIN" => match prefix.and_then(|p| p.split('!').next()) {
            Some(u) if !u.is_empty() => Line::Members(vec![u.to_lowercase()]),
            _ => Line::Ignore,
        },
        "NOTICE" => {
            let text = args.split_once(':').map(|(_, m)| m).unwrap_or(args);
            Line::Notice(text.to_string())
        }
        _ => Line::Ignore,
    }
}

fn parse_tags(s: &str) -> std::collections::HashMap<String, String> {
    s.split(';')
        .filter_map(|kv| kv.split_once('='))
        .map(|(k, v)| (k.to_string(), unescape_tag(v)))
        .collect()
}

/// IRCv3 tag value unescaping.
fn unescape_tag(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    let mut chars = v.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some(':') => out.push(';'),
                Some('s') => out.push(' '),
                Some('r') => out.push('\r'),
                Some('n') => out.push('\n'),
                Some('\\') => out.push('\\'),
                Some(other) => out.push(other),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn parse_privmsg(
    tags: &std::collections::HashMap<String, String>,
    prefix: Option<&str>,
    args: &str,
) -> Option<ChatMessage> {
    // args = "#channel :message text"
    let (_, text) = args.split_once(" :").or_else(|| args.split_once(':'))?;
    let login = prefix
        .and_then(|p| p.split('!').next())
        .map(str::to_string)
        .or_else(|| tags.get("login").cloned())
        .unwrap_or_default();
    let display_name = tags.get("display-name").filter(|s| !s.is_empty()).cloned().unwrap_or_else(|| login.clone());

    Some(ChatMessage {
        id: tags.get("id").cloned().unwrap_or_else(|| format!("m-{}", crate::poller::now_ms())),
        login,
        display_name,
        color: tags.get("color").filter(|c| !c.is_empty()).cloned(),
        badges: parse_badges(tags.get("badges").map(String::as_str).unwrap_or("")),
        fragments: build_fragments(text, tags.get("emotes").map(String::as_str).unwrap_or("")),
        system: false,
        ts: crate::poller::now_ms(),
        reply_parent_msg_id: tags.get("reply-parent-msg-id").filter(|s| !s.is_empty()).cloned(),
        reply_parent_user_login: tags.get("reply-parent-user-login").filter(|s| !s.is_empty()).cloned(),
        reply_parent_display_name: tags.get("reply-parent-display-name").filter(|s| !s.is_empty()).cloned(),
        reply_parent_msg_body: tags.get("reply-parent-msg-body").filter(|s| !s.is_empty()).cloned(),
    })
}

fn parse_badges(s: &str) -> Vec<String> {
    s.split(',').filter(|b| !b.is_empty()).filter_map(|b| b.split('/').next()).map(str::to_string).collect()
}

/// Splits the message into text and emote fragments using the `emotes` tag
/// (`<id>:<start>-<end>[,<start>-<end>][/<id>:...]`). Ranges index code points.
fn build_fragments(text: &str, emotes: &str) -> Vec<Fragment> {
    let chars: Vec<char> = text.chars().collect();
    if emotes.is_empty() {
        return vec![Fragment::Text { text: text.to_string() }];
    }

    // (start, end_inclusive, emote_id)
    let mut spans: Vec<(usize, usize, &str)> = Vec::new();
    for group in emotes.split('/') {
        let Some((id, ranges)) = group.split_once(':') else { continue };
        for r in ranges.split(',') {
            if let Some((a, b)) = r.split_once('-') {
                if let (Ok(a), Ok(b)) = (a.parse::<usize>(), b.parse::<usize>()) {
                    if a <= b && b < chars.len() {
                        spans.push((a, b, id));
                    }
                }
            }
        }
    }
    if spans.is_empty() {
        return vec![Fragment::Text { text: text.to_string() }];
    }
    spans.sort_by_key(|s| s.0);

    let mut out = Vec::new();
    let mut cursor = 0usize;
    for (a, b, id) in spans {
        if a < cursor {
            continue; // overlapping / out of order guard
        }
        if a > cursor {
            let t: String = chars[cursor..a].iter().collect();
            if !t.is_empty() {
                out.push(Fragment::Text { text: t });
            }
        }
        let name: String = chars[a..=b].iter().collect();
        out.push(Fragment::Emote { text: name, url: format!("{EMOTE_CDN}/{id}/default/dark/2.0") });
        cursor = b + 1;
    }
    if cursor < chars.len() {
        let t: String = chars[cursor..].iter().collect();
        if !t.is_empty() {
            out.push(Fragment::Text { text: t });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ping_pong() {
        assert!(matches!(parse_line("PING :tmi.twitch.tv"), Line::Ping(t) if t == "tmi.twitch.tv"));
    }

    #[test]
    fn privmsg_with_emote_and_badges() {
        let raw = "@badges=broadcaster/1,subscriber/0;color=#1E90FF;display-name=Coder;emotes=25:6-10;id=abc :coder!coder@coder.tmi.twitch.tv PRIVMSG #chan :Hello Kappa world";
        let Line::Message(m) = parse_line(raw) else { panic!("not a message") };
        assert_eq!(m.display_name, "Coder");
        assert_eq!(m.login, "coder");
        assert_eq!(m.color.as_deref(), Some("#1E90FF"));
        assert_eq!(m.badges, vec!["broadcaster", "subscriber"]);
        // "Hello " / emote "Kappa" / " world"
        assert_eq!(m.fragments.len(), 3);
        assert!(matches!(&m.fragments[0], Fragment::Text { text } if text == "Hello "));
        assert!(matches!(&m.fragments[1], Fragment::Emote { text, url } if text == "Kappa" && url.contains("/25/")));
        assert!(matches!(&m.fragments[2], Fragment::Text { text } if text == " world"));
    }

    #[test]
    fn plain_message_is_one_text_fragment() {
        let raw = ":a!a@a.tmi.twitch.tv PRIVMSG #c :just text";
        let Line::Message(m) = parse_line(raw) else { panic!() };
        assert_eq!(m.fragments.len(), 1);
        assert!(matches!(&m.fragments[0], Fragment::Text { text } if text == "just text"));
    }

    #[test]
    fn roomstate_gives_room_id() {
        let raw = "@emote-only=0;room-id=12345;slow=0 :tmi.twitch.tv ROOMSTATE #chan";
        assert!(matches!(parse_line(raw), Line::RoomState(id) if id == "12345"));
    }

    #[test]
    fn names_and_joins_are_members() {
        match parse_line(":me.tmi.twitch.tv 353 me = #chan :Pazzer pal_9 bob") {
            Line::Members(v) => assert_eq!(v, vec!["pazzer", "pal_9", "bob"]),
            _ => panic!("expected members"),
        }
        match parse_line(":pazzer!pazzer@pazzer.tmi.twitch.tv JOIN #chan") {
            Line::Members(v) => assert_eq!(v, vec!["pazzer"]),
            _ => panic!("expected members"),
        }
    }

    #[test]
    fn notice_is_surfaced() {
        let raw = ":tmi.twitch.tv NOTICE * :Login authentication failed";
        assert!(matches!(parse_line(raw), Line::Notice(t) if t.contains("authentication failed")));
    }

    #[test]
    fn reply_tags_are_captured() {
        let raw = "@display-name=u;reply-parent-msg-id=abc-123;reply-parent-user-login=orig;reply-parent-display-name=Orig;reply-parent-msg-body=hello\\sthere :u!u@u.tmi.twitch.tv PRIVMSG #c :replying";
        let Line::Message(m) = parse_line(raw) else { panic!() };
        assert_eq!(m.reply_parent_msg_id.as_deref(), Some("abc-123"));
        assert_eq!(m.reply_parent_user_login.as_deref(), Some("orig"));
        assert_eq!(m.reply_parent_display_name.as_deref(), Some("Orig"));
        assert_eq!(m.reply_parent_msg_body.as_deref(), Some("hello there"));
    }

    #[test]
    fn unicode_emote_ranges() {
        // Leading multibyte char shifts byte offsets; code-point ranges must still line up.
        let raw = "@emotes=1:2-3;display-name=u :u!u@u.tmi.twitch.tv PRIVMSG #c :é :) !";
        let Line::Message(m) = parse_line(raw) else { panic!() };
        assert!(m.fragments.iter().any(|f| matches!(f, Fragment::Emote { text, .. } if text == ":)")));
    }
}
