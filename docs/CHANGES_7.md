# CHANGES_7 — YouTube Videos tab: channel-grouped list + focused video view

Replaces the flat card grid (CHANGES_6) with a scrollable, **channel-grouped**
browser and a proper **single-video view** (player + collapsible description +
collapsible comments + Like).

## OAuth scope escalation

- `src/shared/constants.js`: `GOOGLE_SCOPES` →
  `['https://www.googleapis.com/auth/youtube.force-ssl']` (superset of readonly;
  also allows `videos.rate` and `subscriptions.delete`).
- `src/main/auth/google.js` `authorize()` stores the granted `scope` string on
  the token (`tokens.google.scope`).
- `src/main/poller.js` `publicAuthState()` → `google.canWrite` (true only when
  the grant includes `youtube.force-ssl` or `youtube`). Existing readonly-only
  users get `canWrite:false` → Like / Unsubscribe are disabled with a
  "Re-authenticate" hint.
- `docs/SETUP.md` updated (scope, consent-screen note, re-auth instructions,
  §3b quota).

## Main process

### `src/main/media/youtube.js`

- **`fetchSubUploads`** → grouped, **un-hydrated**:
  `{ fetchedAt, channels: { [channelId]: { channelId, title, avatar, newestAt,
  videos: [ {videoId,title,publishedAt,thumbnail} … ≤ perChannel ] } } }`.
  `avatar` from the matching `cache.youtubeSubs` item. No `videos.list` batch —
  cost ≈ 1 unit/channel. `perChannel` default 10.
- **`videoDetails(id, token, {withRating})`** — `videos.list` (+ `videos.getRating`
  when `withRating`) → `{title, channelId, channelTitle, description, publishedAt,
  durationSec, viewCount, likeCount, live, myRating}`.
- **`comments(id, token, pageToken)`** — `commentThreads.list` (order=relevance,
  20/page) → `{disabled, items:[{author,authorAvatar,text,likeCount,publishedAt,
  replyCount}], nextPageToken}`; 403 `commentsDisabled` → `{disabled:true}`.
- **`rate(id, 'like'|'none', token)`** — `POST videos/rate`.
- **`unsubscribe(channelId, token)`** — `subscriptions.list?forChannelId` → id →
  `subscriptions.delete`.
- `search` / `trending` — now return the flat **row** shape
  `{videoId,title,channelId,channelTitle,publishedAt,thumbnail}`.

### `src/main/poller.js`

- `ensureFeed` stores the grouped cache (drops `youtubeFeedMax`).
- Passthroughs `videoDetails` / `videoComments` / `rateVideo` /
  `unsubscribeChannel` (token-checked; the last two also require `canWrite`).
  `unsubscribeChannel` prunes `cache.youtubeSubs` + `cache.youtubeFeed.channels`
  and re-sends `youtube:subs`.

### `src/main/ipc.js` / `src/preload/index.js` / `src/main/store.js`

- New IPC: `youtube:videoDetails`, `youtube:comments`, `youtube:rate`,
  `youtube:unsubscribe`, `youtube:seen`, `youtube:seenAdd`. `youtube:feed` now
  returns the grouped shape.
- `window.api.youtube` gains `videoDetails, comments, rate, unsubscribe, seen,
  seenAdd`.
- `store.js`: `cache.youtubeFeed = { fetchedAt:0, channels:{} }`; new top-level
  `youtubeSeen: []` (FIFO cap 4000) — drives the "new" dots, written only via
  the dedicated `youtube:seenAdd` handler.
- `constants.js`: `youtubeFeedPerChannel` default 10; removed `youtubeFeedMax`.

## Renderer

### `src/renderer/ytfeed.js` (rewrite)

- **Toolbar**: `Subscriptions` / `Trending` chips · search · `↻` · `+ URL`
  (opens the focused view for a pasted id).
- **List view** (`.yt-list`):
  - Subscriptions → `.yt-chan` rows: avatar, name, "newest … ago", a
    `.yt-new-dot` when any of the channel's ≤10 uploads is unseen, chevron.
    Click expands → an **Unsubscribe** button + 10 `.yt-vid` rows.
  - Trending / search → flat `.yt-vid` rows (thumb, title, channel, date,
    new-dot).
- **Focused video view** (`.yt-video`, shown via a `view-video` class on the
  pane): own `<webview>` player (+ mute toggle), title/channel/views, **Like**
  (optimistic; disabled + hint when `!canWrite`), collapsible **Description**
  (URLs → `openExternal`), collapsible **Comments** (lazy, "Load more",
  comments-off notice). `← Back` returns to the list.
- Opening a video marks it seen (`youtube:seenAdd`); Back re-renders the list so
  the dots update. Player audio is muted while another tab is in front.
- **Removed**: the Browse/Watching multi-tile grid for this tab —
  `renderer.js` no longer calls `createGrid` for `kind==='ytvideos'` (pane
  renders `.yt-list` instead of `.grid-tiles`).

### `src/renderer/settings.js`

- YouTube Videos section: read-only/`canWrite` status + re-auth hint, feed depth
  (`youtubeFeedPerChannel`, 3–15), "Refresh feed now" + "N channels / updated /
  ~units" note. Dropped the autoplay + max-videos controls.

### `src/renderer/styles.css`

- Replaced `.yt-card*` grid rules with `.yt-list` / `.yt-chan*` / `.yt-vid*` /
  `.yt-video*` / `.yt-comment*` / `.yt-new-dot` and
  `.grid-pane.view-video` toggling.

## Fixes after user testing

- **Black `ytvideos` pane** — removing its `createGrid` instance also removed the
  only code toggling `.pane-active` on that pane (base rule is
  `visibility:hidden`). `ytfeed.js`'s store subscription now toggles
  `pane-active` itself from `state.view/activeTab`.
- **Description showed one line** — the `<details>` opened to a single visual
  line. Now `open` by default; `renderDescription()` normalises newlines and
  joins lines with `<br>` (robust regardless of `white-space`); `.yt-desc-body`
  gets `max-height:340px; overflow-y:auto`.
- **Comments 403 "insufficient authentication scopes"** — `commentThreads.list`
  is rejected on a read-only Google grant. `media/youtube.js` now maps that 403
  to `{ needsAuth: true }`, and `ytfeed.loadComments` shows a
  "Re-authenticate with Google" note up front when `!auth.google.canWrite`
  (same gate as Like / Unsubscribe) instead of calling and failing.

## Verification

Not boot-tested here (dev instance holds port 47823). `node --check` clean on
every changed file; `iso8601ToSeconds` / `uploadsPlaylistId` unit-sanity-checked.
Run the plan's checklist: re-auth for write scope, channel list + new dots +
expand + unsubscribe, video view (player / description / comments / like +
persistence), Trending flat list, tab-switch mute, and the readonly-token
fallback.
