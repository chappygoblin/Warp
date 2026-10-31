# CHANGES_6 — YouTube Videos browse tab

Replaces the YouTube Videos tab's paste-a-URL box with a real browsing UI: a
scrollable grid of video **cards rendered in our own DOM** (thumbnail, title,
channel, age, view count, duration), sourced from the YouTube Data API in the
main process. Clicking a card opens the video as a `youtube-nocookie` embed
player tile and flips the pane to a "Watching" view.

## Main process

### New `src/main/media/youtube.js`

Same style as `src/main/live/youtube.js`; reuses `getJson` / `withBackoff` /
`mapPool` from `src/main/net.js`.

- `fetchSubUploads({channels, exclude, perChannel, max, concurrency, politeDelayMs, accessToken})`
  — per non-excluded subscribed channel, `playlistItems.list` on its uploads
  playlist (`UC…`→`UU…`), 1 unit each; merge, de-dup, newest-first, cap to `max`;
  then batched `videos.list` (1 unit/50, per-batch try/catch) for duration
  (ISO-8601 → seconds), view count and live flag. Returns `{fetchedAt, items, quotaUsed}`.
- `search({q, max, accessToken})` — `search.list` (100 units) + `videos.list`
  details.
- `trending({max, accessToken})` — `videos.list?chart=mostPopular` (1 unit).
- `toCard()` normalises all three to `{videoId, title, channelId, channelTitle,
  publishedAt, durationSec, viewCount, live, thumbnail}` where
  `thumbnail = https://i.ytimg.com/vi/<id>/mqdefault.jpg`.

### `src/main/poller.js`

- `ensureFeed(force)` + `feedInFlight` coalescing (mirrors `ensureSubs`). Uses
  `validGoogleAccessToken()` + `ensureSubs(false)`, reads
  `youtubeFeedPerChannel` / `youtubeFeedMax` / `youtubeConcurrency` /
  `youtubePoliteDelayMs`, TTL-gates on `youtubeFeedTtlMin` unless forced, writes
  `cache.youtubeFeed`.
- `searchVideos(q)` / `trendingVideos()` — token-checked passthroughs, no cache.

### `src/main/ipc.js` — new handlers

`youtube:feed` (cached read + `stale` flag), `youtube:feedRefresh`
(`ensureFeed(true)`), `youtube:search`, `youtube:trending`. The last three throw
`Connect Google first.` when there is no Google token.

### `src/main/store.js` / `src/shared/constants.js`

- `cache.youtubeFeed = { fetchedAt: 0, items: [] }`.
- `DEFAULT_SETTINGS`: `youtubeFeedPerChannel: 4`, `youtubeFeedMax: 240`,
  `youtubeFeedTtlMin: 30`.

### `src/preload/index.js`

New `window.api.youtube = { feed, refreshFeed, search, trending }` (pull model,
no new event channels).

## Renderer

### New `src/renderer/ytfeed.js` — `createYtFeed(paneEl)`

Owns the ytvideos pane's `.pane-toolbar` and a new `.yt-browse` grid.

- Toolbar: `Browse / Watching (n)` toggle · `Subscriptions` / `Trending` chips ·
  search box · `↻` refresh · a collapsible `+ URL` input (the old paste-a-URL
  affordance; `parseYouTubeId` moved here from `grid.js`).
- Lazy first load: on first entering the tab with Google connected, loads the
  cached feed and refreshes it if empty/stale.
- Card grid is our own DOM. Whole-card click = open + switch to Watching; the
  hover `+` button = queue without switching.
- `setMode('browse')` mutes the pane's player tiles (saving a local `muteMemory`)
  and restores them on `setMode('watching')` — same pattern as
  `state.setActiveTab`, gated on `backgroundTabsMuted`. Auto-returns to Browse
  when the last player is closed.

### Other renderer changes

- `renderer.js` — ytvideos pane markup gains `<div class="yt-browse">`; calls
  `createYtFeed(pane)` after `createGrid`.
- `grid.js` — `paintToolbar()` is a no-op for `kind==='ytvideos'` now (ytfeed
  owns it); `parseYouTubeId` removed (moved to `ytfeed.js`). Player tiles,
  `videoUrl()`, mute/zoom/drag unchanged.
- `styles.css` — `.yt-bar` toolbar, `.yt-card*` grid
  (`repeat(auto-fill,minmax(240px,1fr))`, 2-line title clamp, duration badge),
  and the mode toggle: `.mode-browse .grid-tiles` goes
  `position:absolute; visibility:hidden` (tiles keep playing);
  `.mode-watching .yt-browse` goes `display:none`.
- `settings.js` — YouTube Videos section gains "Browse feed" controls
  (`youtubeFeedPerChannel`, `youtubeFeedMax`), a "Refresh feed now" button and a
  "N videos, updated … · ~N API units" note.

## Quota

Subs feed refresh ≈ `(subs − excluded) + ceil(collected/50)` units (~105 for
~100 subs); TTL-gated (30 min) + manual. Trending ≈ 1 unit. Search ≈ 101
units/query. Well under the 10 000/day default; the estimate is shown in Settings.

## Verification

Not boot-tested here (dev instance holds port 47823). `node --check` clean on
every changed file. Run the checklist in the plan: feed loads with thumbnails,
click-to-watch + Browse/Watching toggle + mute restore, Trending, Search, the
Settings refresh button, and the no-Google-connection state.
