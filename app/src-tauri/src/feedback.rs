//! The Feedback section in Settings: turn a typed report into a pre-filled
//! GitHub "new issue" URL and hand it to the browser.
//!
//! No token and no API call. GitHub's issue form accepts `type`, `title`, `body`
//! and `labels` as query parameters, so the app only ever *builds a link* — the
//! user reviews and submits it on github.com, and nothing reaches the repo
//! without that click. `type` sets GitHub's issue *Type* field (Bug / Feature);
//! `labels` is kept as well so the report is still filed correctly if the repo
//! or the filer's permissions drop the type. `template` is deliberately not passed: pre-filling a
//! `.github/ISSUE_TEMPLATE/*.yml` form ignores `body`, which would drop
//! everything the user typed. The templates still apply when someone opens the
//! repo's own New issue chooser.

use anyhow::bail;
use serde::Deserialize;

pub const REPO: &str = "chappygoblin/Warp";

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Bug,
    Feature,
}

impl Kind {
    /// The issue *Type* field on github.com (Bug / Feature / Task).
    pub fn type_name(self) -> &'static str {
        match self {
            Kind::Bug => "Bug",
            Kind::Feature => "Feature",
        }
    }

    /// A label that already exists on a fresh GitHub repository.
    pub fn label(self) -> &'static str {
        match self {
            Kind::Bug => "bug",
            Kind::Feature => "enhancement",
        }
    }

    fn prefix(self) -> &'static str {
        match self {
            Kind::Bug => "[Bug] ",
            Kind::Feature => "[Feature] ",
        }
    }
}

pub fn issue_url(kind: Kind, title: &str, body: &str, version: &str) -> anyhow::Result<String> {
    let title = title.trim();
    if title.is_empty() {
        bail!("Add a title before opening the issue");
    }
    if title.chars().count() > 120 {
        bail!("Keep the title under 120 characters");
    }
    if body.chars().count() > 4000 {
        bail!("Keep the details under 4000 characters");
    }

    let mut text = String::new();
    if !body.trim().is_empty() {
        text.push_str(body.trim());
        text.push_str("\n\n");
    }
    text.push_str("---\nFiled from Warp ");
    text.push_str(version);
    text.push_str(" on Windows.");

    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("type", kind.type_name())
        .append_pair("labels", kind.label())
        .append_pair("title", &format!("{}{}", kind.prefix(), title))
        .append_pair("body", &text)
        .finish();
    Ok(format!("https://github.com/{REPO}/issues/new?{query}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bug_url_carries_the_bug_label_and_escaped_text() {
        let url = issue_url(Kind::Bug, "  Chat dies after a raid ", "One line\nand & more", "0.3.2").unwrap();
        assert!(url.starts_with("https://github.com/chappygoblin/Warp/issues/new?"));
        assert!(url.contains("type=Bug"));
        assert!(url.contains("labels=bug"));
        assert!(url.contains("title=%5BBug%5D+Chat+dies+after+a+raid"));
        assert!(url.contains("body=One+line%0Aand+%26+more"));
        assert!(url.contains("Warp+0.3.2+on+Windows"));
    }

    #[test]
    fn feature_url_uses_the_enhancement_label() {
        let url = issue_url(Kind::Feature, "Show uptime", "", "0.3.2").unwrap();
        assert!(url.contains("type=Feature"));
        assert!(url.contains("labels=enhancement"));
        assert!(url.contains("title=%5BFeature%5D+Show+uptime"));
        // Empty details still leave the version footer.
        assert!(url.contains("body=---%0AFiled+from+Warp"));
    }

    #[test]
    fn empty_and_long_titles_are_refused() {
        assert!(issue_url(Kind::Bug, "   ", "", "0.3.2").is_err());
        assert!(issue_url(Kind::Bug, &"x".repeat(121), "", "0.3.2").is_err());
    }
}
