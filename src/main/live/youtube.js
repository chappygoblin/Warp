// YouTube live detection.
//
//  - Subscriptions: /youtube/v3/subscriptions (1 unit/page). Cached 24h.
//  - Live status (default, no quota): fetch each channel's /live HTML and look
//    for live markers. Staggered with bounded concurrency + polite delay.
//  - Opt-in fallback: search.list?eventType=live (100 units/channel/sweep).
//  - Exclude list prunes channels from the sweep.

const log = require('../logger');
const { getJson, fetchWithTimeout, withBackoff, mapPool, BROWSER_UA } = require('../net');

const SUBS_TTL_MS = 24 * 3600 * 1000;

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------
async function fetchSubscriptions(accessToken) {
  if (!accessToken) throw new Error('Not signed in to YouTube.');
  const items = [];
  let pageToken = '';
  let guard = 0;
  do {
    const url = new URL('https://www.googleapis.com/youtube/v3/subscriptions');
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('mine', 'true');
    url.searchParams.set('maxResults', '50');
    url.searchParams.set('order', 'alphabetical');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    // eslint-disable-next-line no-await-in-loop
    const page = await withBackoff(
      () => getJson(url.toString(), { headers: { Authorization: `Bearer ${accessToken}` } }),
      { label: 'youtube/subscriptions' },
    );
    for (const it of page.items || []) {
      const sn = it.snippet || {};
      const thumbs = sn.thumbnails || {};
      items.push({
        channelId: sn.resourceId && sn.resourceId.channelId,
        title: sn.title || '',
        thumbnail: (thumbs.default || thumbs.medium || {}).url || '',
      });
    }
    pageToken = page.nextPageToken || '';
  } while (pageToken && ++guard < 60);

  log.info(`YouTube: pulled ${items.length} subscriptions`);
  return { fetchedAt: Date.now(), items: items.filter((x) => x.channelId) };
}

function subsAreFresh(cache) {
  return cache && cache.fetchedAt && Date.now() - cache.fetchedAt < SUBS_TTL_MS;
}

// ---------------------------------------------------------------------------
// No-quota HTML live detection
// ---------------------------------------------------------------------------
function parseLiveFromHtml(html) {
  if (!html || html.length < 500) return { live: false };

  // Canonical link tells us the "resolved" page for /live.
  const canon = /<link\s+rel="canonical"\s+href="([^"]+)"/i.exec(html);
  const canonHref = canon ? canon[1] : '';
  const watchMatch = /watch\?v=([\w-]{6,})/.exec(canonHref) || /"videoId":"([\w-]{6,})"/.exec(html);
  const videoId = watchMatch ? watchMatch[1] : null;

  const hasIsLive = /"isLive":\s*true/.test(html) || /"isLiveNow":\s*true/.test(html);
  const hasLiveBroadcast =
    /"isLiveBroadcast":\s*true/.test(html) || /itemprop="isLiveBroadcast"\s+content="True"/i.test(html);
  const hasHls = /"hlsManifestUrl":"/.test(html);
  const liveBadge = /"style":"LIVE"/.test(html) || /BADGE_STYLE_TYPE_LIVE_NOW/.test(html);

  // Require a canonical watch link AND at least one strong live marker; the /live
  // path 302s to the live watch page only while actually live.
  const canonicalIsWatch = /watch\?v=/.test(canonHref);
  const live = !!(videoId && (canonicalIsWatch || hasHls) && (hasIsLive || hasLiveBroadcast || hasHls || liveBadge));

  let title = null;
  const tm =
    /<meta\s+name="title"\s+content="([^"]+)"/i.exec(html) ||
    /<meta\s+property="og:title"\s+content="([^"]+)"/i.exec(html);
  if (tm) title = decodeEntities(tm[1]);

  return { live, videoId, title };
}

function decodeEntities(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

async function checkChannelHtml(channel, prev) {
  const url = `https://www.youtube.com/channel/${channel.channelId}/live?hl=en`;
  const headers = {
    'User-Agent': BROWSER_UA,
    'Accept-Language': 'en-US,en;q=0.9',
    Accept: 'text/html',
  };
  if (prev && prev.etag) headers['If-None-Match'] = prev.etag;
  const res = await fetchWithTimeout(url, { headers, redirect: 'follow' }, 12000);
  if (res.status === 304 && prev) {
    return { ...prev, checkedAt: Date.now(), stale: false };
  }
  if (!res.ok) {
    const e = new Error(`HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  const etag = res.headers.get('etag') || null;
  const html = await res.text();
  const parsed = parseLiveFromHtml(html);
  return {
    channelId: channel.channelId,
    title: parsed.title || channel.title,
    channelTitle: channel.title,
    live: parsed.live,
    videoId: parsed.videoId || null,
    etag,
    checkedAt: Date.now(),
    stale: false,
  };
}

// ---------------------------------------------------------------------------
// Opt-in search.list fallback (100 units / channel)
// ---------------------------------------------------------------------------
async function checkChannelSearch(channel, accessToken) {
  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('channelId', channel.channelId);
  url.searchParams.set('eventType', 'live');
  url.searchParams.set('type', 'video');
  url.searchParams.set('maxResults', '1');
  const j = await getJson(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const it = j.items && j.items[0];
  return {
    channelId: channel.channelId,
    channelTitle: channel.title,
    live: !!it,
    videoId: it ? it.id.videoId : null,
    title: it ? decodeEntities(it.snippet.title) : channel.title,
    checkedAt: Date.now(),
    stale: false,
  };
}

/**
 * Sweep all (non-excluded) subscribed channels for live status.
 * @param {object} opts
 * @param {Array} opts.channels       subscription items [{channelId,title,thumbnail}]
 * @param {Set<string>} opts.exclude  channelIds to skip
 * @param {object} opts.prev          previous youtubeLive map { [channelId]: entry }
 * @param {number} opts.concurrency
 * @param {number} opts.politeDelayMs
 * @param {boolean} opts.useSearch
 * @param {string} opts.accessToken   (required if useSearch)
 * @returns {Promise<{map:object, live:Array}>}
 */
async function sweepLive(opts) {
  const {
    channels,
    exclude = new Set(),
    prev = {},
    concurrency = 6,
    politeDelayMs = 350,
    useSearch = false,
    accessToken = null,
  } = opts;

  const targets = channels.filter((c) => c.channelId && !exclude.has(c.channelId));
  const map = { ...prev };
  let quotaUsed = 0;

  await mapPool(targets, useSearch ? Math.min(3, concurrency) : concurrency, async (ch) => {
    try {
      let entry;
      if (useSearch) {
        entry = await checkChannelSearch(ch, accessToken);
        quotaUsed += 100;
      } else {
        entry = await checkChannelHtml(ch, prev[ch.channelId]);
      }
      map[ch.channelId] = entry;
    } catch (e) {
      // Degrade gracefully: keep last known, mark stale, back off on this one.
      const last = prev[ch.channelId];
      map[ch.channelId] = last
        ? { ...last, stale: true, checkedAt: Date.now(), lastError: e.status || e.message }
        : {
            channelId: ch.channelId,
            channelTitle: ch.title,
            live: false,
            stale: true,
            checkedAt: Date.now(),
            lastError: e.status || e.message,
          };
      log.warn(`YouTube live check failed for ${ch.title} (${ch.channelId}): ${e.status || e.message}`);
    }
    if (politeDelayMs) await new Promise((r) => setTimeout(r, politeDelayMs + Math.random() * 200));
  });

  const byId = Object.fromEntries(channels.map((c) => [c.channelId, c]));
  const live = Object.values(map)
    .filter((e) => e && e.live && byId[e.channelId])
    .map((e) => {
      const c = byId[e.channelId] || {};
      return {
        platform: 'youtube',
        channel: e.videoId, // tile key = video id (watch?v=)
        channelId: e.channelId,
        name: c.title || e.channelTitle || 'YouTube channel',
        title: e.title || '',
        game: '',
        viewers: null,
        thumbnail: c.thumbnail || (e.videoId ? `https://i.ytimg.com/vi/${e.videoId}/mqdefault.jpg` : ''),
        stale: !!e.stale,
        url: e.videoId ? `https://www.youtube.com/watch?v=${e.videoId}` : '',
      };
    })
    .filter((x) => x.channel);

  log.info(`YouTube sweep: ${targets.length} checked, ${live.length} live${useSearch ? `, ~${quotaUsed} quota units` : ' (no quota)'}`);
  return { map, live, quotaUsed };
}

module.exports = {
  fetchSubscriptions,
  subsAreFresh,
  sweepLive,
  parseLiveFromHtml,
  SUBS_TTL_MS,
};
