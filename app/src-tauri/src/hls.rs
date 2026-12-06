//! `hls://` custom protocol.
//!
//! The UI plays streams with hls.js in its own <video> element. Every playlist
//! and segment request goes through this proxy so that:
//!   - there are no CORS problems with provider CDNs,
//!   - the UI never talks to third-party hosts directly (allowlisted here),
//!   - tiles can request a "low" master playlist containing only the
//!     lowest-bitrate video rendition (cheap 10+ tile grids).
//!
//! URL shape (what the UI loads):
//!   Windows:  http://hls.localhost/p?u=<urlencoded upstream>[&q=low]
//!   Others:   hls://localhost/p?u=<urlencoded upstream>[&q=low]

use tauri::http::{header, Request, Response, StatusCode};
use url::Url;

/// Upstream host suffixes the proxy will fetch from.
const ALLOWED_HOST_SUFFIXES: &[&str] = &[
    "ttvnw.net",       // Twitch usher + playlists
    "live-video.net",  // Twitch / Kick (IVS) playlists + segments
    "jtvnw.net",       // Twitch CDN
    "twitch.tv",
    "googlevideo.com", // YouTube (phase 5)
    "youtube.com",
    "kick.com",        // Kick (phase 6)
];

pub fn base() -> &'static str {
    if cfg!(windows) {
        "http://hls.localhost/"
    } else {
        "hls://localhost/"
    }
}

pub fn proxied(upstream: &str, low: bool) -> String {
    let enc: String = url::form_urlencoded::byte_serialize(upstream.as_bytes()).collect();
    format!("{}p?u={}{}", base(), enc, if low { "&q=low" } else { "" })
}

fn host_allowed(u: &Url) -> bool {
    if u.scheme() != "https" {
        return false;
    }
    match u.host_str() {
        Some(h) => ALLOWED_HOST_SUFFIXES.iter().any(|s| h == *s || h.ends_with(&format!(".{s}"))),
        None => false,
    }
}

fn reply(status: StatusCode, content_type: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
        .header(header::CACHE_CONTROL, "no-store")
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn err(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    reply(status, "text/plain", msg.as_bytes().to_vec())
}

pub async fn handle(http: &reqwest::Client, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    if req.method() == tauri::http::Method::OPTIONS {
        return reply(StatusCode::NO_CONTENT, "text/plain", Vec::new());
    }
    // Parse ?u=...&q=... from the request URI.
    let full = format!("http://x{}", req.uri().path_and_query().map(|p| p.as_str()).unwrap_or("/"));
    let Ok(me) = Url::parse(&full) else { return err(StatusCode::BAD_REQUEST, "bad uri") };
    let mut upstream = None;
    let mut low = false;
    for (k, v) in me.query_pairs() {
        match k.as_ref() {
            "u" => upstream = Some(v.into_owned()),
            "q" => low = v == "low",
            _ => {}
        }
    }
    let Some(upstream) = upstream else { return err(StatusCode::BAD_REQUEST, "missing u") };
    let Ok(target) = Url::parse(&upstream) else { return err(StatusCode::BAD_REQUEST, "bad u") };
    if !host_allowed(&target) {
        tracing::warn!(host = ?target.host_str(), "hls proxy: host not allowed");
        return err(StatusCode::FORBIDDEN, "host not allowed");
    }

    let resp = match http.get(target.clone()).send().await {
        Ok(r) => r,
        Err(e) => {
            tracing::debug!("hls upstream error: {e}");
            return err(StatusCode::BAD_GATEWAY, "upstream error");
        }
    };
    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let ctype = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let final_url = resp.url().clone();
    let bytes = match resp.bytes().await {
        Ok(b) => b,
        Err(_) => return err(StatusCode::BAD_GATEWAY, "upstream read error"),
    };

    let is_playlist = ctype.to_ascii_lowercase().contains("mpegurl") || final_url.path().ends_with(".m3u8");
    if is_playlist && status.is_success() {
        let text = String::from_utf8_lossy(&bytes);
        let out = rewrite_playlist(&text, &final_url, low);
        return reply(status, "application/vnd.apple.mpegurl", out.into_bytes());
    }
    reply(status, &ctype, bytes.to_vec())
}

/// Rewrites every URI in a playlist to go back through this proxy. If `low` and
/// this is a master playlist, keeps only the lowest-bandwidth variant that has
/// video (a RESOLUTION attribute).
///
/// Twitch low latency: with `fast_bread=true` Twitch lists the next segments
/// early as `#EXT-X-TWITCH-PREFETCH:<url>`, before they are finished. hls.js
/// ignores that tag, which leaves the app several seconds behind the Twitch
/// site, so each one is listed as an ordinary segment instead (the same
/// approach Streamlink uses). Its duration is taken from the last #EXTINF.
pub fn rewrite_playlist(body: &str, base_url: &Url, low: bool) -> String {
    let lines: Vec<&str> = body.lines().collect();
    let mut keep = vec![true; lines.len()];
    // Twitch marks server-stitched ads with a DATERANGE of this class; logging
    // it tells us whether a playlist is carrying an ad (vs. a slate/outage).
    if body.contains("stitched-ad") {
        tracing::debug!(playlist = %base_url.path(), "twitch stitched ad in playlist");
    }

    if low && body.contains("#EXT-X-STREAM-INF") {
        // (index of STREAM-INF line, bandwidth)
        let mut variants: Vec<(usize, u64)> = Vec::new();
        for (i, l) in lines.iter().enumerate() {
            if l.starts_with("#EXT-X-STREAM-INF") && l.contains("RESOLUTION=") {
                variants.push((i, attr_u64(l, "BANDWIDTH").unwrap_or(u64::MAX)));
            }
        }
        if let Some(&(best, _)) = variants.iter().min_by_key(|(_, bw)| *bw) {
            for (i, l) in lines.iter().enumerate() {
                if l.starts_with("#EXT-X-STREAM-INF") && i != best {
                    keep[i] = false;
                    // Drop the URI line that follows this variant.
                    if let Some(j) = (i + 1..lines.len()).find(|&j| !lines[j].trim().is_empty()) {
                        if !lines[j].starts_with('#') {
                            keep[j] = false;
                        }
                    }
                }
            }
        }
    }

    let mut out = String::with_capacity(body.len() + 512);
    let mut last_duration = 2.0_f64;
    for (i, line) in lines.iter().enumerate() {
        if !keep[i] {
            continue;
        }
        let t = line.trim();
        if t.is_empty() {
            out.push('\n');
            continue;
        }
        if let Some(d) = t.strip_prefix("#EXTINF:") {
            if let Some(secs) = d.split(',').next().and_then(|s| s.trim().parse::<f64>().ok()) {
                if secs > 0.0 {
                    last_duration = secs;
                }
            }
        }
        if let Some(uri) = t.strip_prefix("#EXT-X-TWITCH-PREFETCH:") {
            if let Ok(abs) = base_url.join(uri.trim()) {
                out.push_str(&format!("#EXTINF:{last_duration:.3},\n"));
                out.push_str(&proxied(abs.as_str(), false));
                out.push('\n');
            }
            continue;
        }
        if t.starts_with('#') {
            out.push_str(&rewrite_uri_attrs(t, base_url));
        } else {
            match base_url.join(t) {
                Ok(abs) => out.push_str(&proxied(abs.as_str(), false)),
                Err(_) => out.push_str(t),
            }
        }
        out.push('\n');
    }
    out
}

/// Reads a numeric attribute such as BANDWIDTH=1234 (not AVERAGE-BANDWIDTH).
fn attr_u64(line: &str, name: &str) -> Option<u64> {
    let attrs = line.split_once(':')?.1;
    attrs.split(',').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        (k.trim() == name).then(|| v.trim().parse().ok()).flatten()
    })
}

/// Rewrites URI="..." attributes inside tag lines (EXT-X-MEDIA, EXT-X-MAP, EXT-X-KEY, ...).
fn rewrite_uri_attrs(line: &str, base_url: &Url) -> String {
    const NEEDLE: &str = "URI=\"";
    let mut out = String::with_capacity(line.len() + 128);
    let mut rest = line;
    while let Some(pos) = rest.find(NEEDLE) {
        let (head, tail) = rest.split_at(pos + NEEDLE.len());
        out.push_str(head);
        match tail.find('"') {
            Some(end) => {
                let uri = &tail[..end];
                match base_url.join(uri) {
                    Ok(abs) => out.push_str(&proxied(abs.as_str(), false)),
                    Err(_) => out.push_str(uri),
                }
                rest = &tail[end..];
            }
            None => {
                rest = tail;
                break;
            }
        }
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn twitch_prefetch_becomes_segments() {
        let base = Url::parse("https://video-edge.abc.ttvnw.net/v1/playlist/x.m3u8").unwrap();
        let media = "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:100\n#EXTINF:2.002,live\nhttps://video-edge.abc.ttvnw.net/v1/segment/a.ts\n#EXT-X-TWITCH-PREFETCH:https://video-edge.abc.ttvnw.net/v1/segment/b.ts\n#EXT-X-TWITCH-PREFETCH:https://video-edge.abc.ttvnw.net/v1/segment/c.ts\n";
        let out = rewrite_playlist(media, &base, false);
        assert!(!out.contains("PREFETCH"));
        assert_eq!(out.matches("#EXTINF:").count(), 3);
        assert!(out.contains("#EXTINF:2.002,\n"));
        assert_eq!(out.matches(&format!("{}p?u=", base_url_prefix())).count(), 3);
    }

    fn base_url_prefix() -> &'static str {
        base()
    }

    const MASTER: &str = "#EXTM3U\n\
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID=\"chunked\",NAME=\"1080p60 (source)\"\n\
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS=\"avc1.64002A,mp4a.40.2\",VIDEO=\"chunked\"\n\
https://video-weaver.example.hls.ttvnw.net/v1/playlist/source.m3u8\n\
#EXT-X-STREAM-INF:BANDWIDTH=230000,RESOLUTION=284x160,CODECS=\"avc1.4D401F,mp4a.40.2\",VIDEO=\"160p30\"\n\
https://video-weaver.example.hls.ttvnw.net/v1/playlist/160p.m3u8\n\
#EXT-X-STREAM-INF:BANDWIDTH=160000,CODECS=\"mp4a.40.2\",VIDEO=\"audio_only\"\n\
https://video-weaver.example.hls.ttvnw.net/v1/playlist/audio.m3u8\n";

    #[test]
    fn low_keeps_only_lowest_video_variant() {
        let base = Url::parse("https://usher.ttvnw.net/api/channel/hls/x.m3u8").unwrap();
        let out = rewrite_playlist(MASTER, &base, true);
        assert!(out.contains("160p.m3u8"));
        assert!(!out.contains("source.m3u8"));
        assert!(!out.contains("audio.m3u8"));
        assert_eq!(out.matches("#EXT-X-STREAM-INF").count(), 1);
        assert!(out.contains(super::base()));
    }

    #[test]
    fn rewrites_relative_segments_and_uri_attrs() {
        let base = Url::parse("https://a.live-video.net/x/y/index.m3u8").unwrap();
        let media = "#EXTM3U\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:2.0,\nseg1.ts\n";
        let out = rewrite_playlist(media, &base, false);
        assert!(out.contains(&proxied("https://a.live-video.net/x/y/init.mp4", false)));
        assert!(out.contains(&proxied("https://a.live-video.net/x/y/seg1.ts", false)));
    }

    #[test]
    fn host_allowlist() {
        assert!(host_allowed(&Url::parse("https://usher.ttvnw.net/a").unwrap()));
        assert!(host_allowed(&Url::parse("https://x.hls.live-video.net/a").unwrap()));
        assert!(!host_allowed(&Url::parse("https://evil.com/a").unwrap()));
        assert!(!host_allowed(&Url::parse("https://ttvnw.net.evil.com/a").unwrap()));
        assert!(!host_allowed(&Url::parse("http://usher.ttvnw.net/a").unwrap()));
    }
}
