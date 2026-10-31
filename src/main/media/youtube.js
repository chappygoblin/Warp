// YouTube data for the YouTube Videos tab.
//
//  - Feed: each subscribed channel's uploads playlist (playlistItems.list,
//    1 unit/channel), grouped by channel, newest-first, no videos.list
//    hydration — list rows only need title/date/thumbnail.
//  - videoDetails / comments / rate / unsubscribe: on-demand, per action.
//  - search / trending: flat lists of the same row shape.

const log = require('../logger');
const { getJson, withBackoff, mapPool } = require('../net');

const API = 'https://www.googleapis.com/youtube/v3';

function auth(accessToken) {
  return { headers: { Authorization: `Bearer ${accessToken}` } };
}

// UCxxxx -> UUxxxx (a channel's auto "uploads" playlist).
function uploadsPlaylistId(channelId) {
  return channelId && channelId.startsWith('UC') ? 'UU' + channelId.slice(2) : null;
}

// ISO-8601 duration (PT#H#M#S, also P#DT...) -> seconds.
function iso8601ToSeconds(d) {
  if (!d || typeof d !== 'string') return 0;
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(d);
  if (!m) return 0;
  const [, days, h, min, s] = m.map((x) => (x ? parseInt(x, 10) : 0));
  return days * 86400 + h * 3600 + min * 60 + s;
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function pickThumb(thumbs) {
  const t = thumbs || {};
  return (t.medium || t.high || t.default || {}).url || '';
}

function toRow(part) {
  return {
    videoId: part.videoId,
    title: decodeEntities(part.title || ''),
    channelId: part.channelId || '',
    channelTitle: decodeEntities(part.channelTitle || ''),
    publishedAt: part.publishedAt || null,
    thumbnail:
      part.thumbnail || (part.videoId ? `https://i.ytimg.com/vi/${part.videoId}/mqdefault.jpg` : ''),
  };
}

// ---- feed: subscription uploads, grouped by channel ---------------
async function fetchSubUploads(opts) {
  const {
    channels = [],
    exclude = new Set(),
    perChannel = 10,
    concurrency = 6,
    politeDelayMs = 250,
    accessToken,
  } = opts;
  if (!accessToken) throw new Error('Not signed in to YouTube.');

  const targets = channels.filter((c) => c.channelId && !exclude.has(c.channelId));
  const out = {};
  let quotaUsed = 0;

  await mapPool(targets, concurrency, async (ch) => {
    const playlistId = uploadsPlaylistId(ch.channelId);
    if (!playlistId) return;
    try {
      const url = new URL(`${API}/playlistItems`);
      url.searchParams.set('part', 'snippet,contentDetails');
      url.searchParams.set('playlistId', playlistId);
      url.searchParams.set('maxResults', String(Math.min(50, Math.max(1, perChannel))));
      const j = await withBackoff(() => getJson(url.toString(), auth(accessToken)), {
        label: 'youtube/playlistItems',
      });
      quotaUsed += 1;
      const videos = [];
      for (const it of j.items || []) {
        const sn = it.snippet || {};
        const cd = it.contentDetails || {};
        const vid = cd.videoId || (sn.resourceId && sn.resourceId.videoId);
        if (!vid) continue;
        videos.push({
          videoId: vid,
          title: decodeEntities(sn.title || ''),
          publishedAt: cd.videoPublishedAt || sn.publishedAt || null,
          thumbnail: pickThumb(sn.thumbnails) || `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`,
        });
      }
      videos.sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0));
      out[ch.channelId] = {
        channelId: ch.channelId,
        title: ch.title || '',
        avatar: ch.thumbnail || '',
        newestAt: videos.length ? videos[0].publishedAt : null,
        videos: videos.slice(0, perChannel),
      };
    } catch (e) {
      log.warn(`YouTube uploads fetch failed for ${ch.title} (${ch.channelId}): ${e.status || e.message}`);
    }
    if (politeDelayMs) await new Promise((r) => setTimeout(r, politeDelayMs + Math.random() * 150));
  });

  const nVids = Object.values(out).reduce((n, c) => n + c.videos.length, 0);
  log.info(`YouTube feed: ${targets.length} channels, ${nVids} videos, ~${quotaUsed} quota units`);
  return { fetchedAt: Date.now(), channels: out, quotaUsed };
}

// ---- single video details ---------------------------------------
async function videoDetails(videoId, accessToken, { withRating = false } = {}) {
  if (!accessToken) throw new Error('Not signed in to YouTube.');
  const url = new URL(`${API}/videos`);
  url.searchParams.set('part', 'snippet,contentDetails,statistics');
  url.searchParams.set('id', videoId);
  const j = await withBackoff(() => getJson(url.toString(), auth(accessToken)), {
    label: 'youtube/videos',
  });
  const it = (j.items || [])[0];
  if (!it) throw new Error('Video not found.');
  const sn = it.snippet || {};
  const out = {
    videoId,
    title: decodeEntities(sn.title || ''),
    channelId: sn.channelId || '',
    channelTitle: decodeEntities(sn.channelTitle || ''),
    description: sn.description || '',
    publishedAt: sn.publishedAt || null,
    durationSec: iso8601ToSeconds((it.contentDetails || {}).duration),
    viewCount: Number((it.statistics || {}).viewCount ?? 0) || null,
    likeCount: Number((it.statistics || {}).likeCount ?? 0) || null,
    live: sn.liveBroadcastContent && sn.liveBroadcastContent !== 'none',
    myRating: 'none',
  };
  if (withRating) {
    try {
      const r = new URL(`${API}/videos/getRating`);
      r.searchParams.set('id', videoId);
      const rj = await getJson(r.toString(), auth(accessToken));
      out.myRating = ((rj.items || [])[0] || {}).rating || 'none';
    } catch (e) {
      log.warn('youtube/getRating failed:', e.status || e.message);
    }
  }
  return out;
}

// ---- comments -------------------------------------------------
async function comments(videoId, accessToken, pageToken) {
  if (!accessToken) throw new Error('Not signed in to YouTube.');
  const url = new URL(`${API}/commentThreads`);
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('videoId', videoId);
  url.searchParams.set('order', 'relevance');
  url.searchParams.set('maxResults', '20');
  if (pageToken) url.searchParams.set('pageToken', pageToken);
  let j;
  try {
    j = await getJson(url.toString(), auth(accessToken));
  } catch (e) {
    const reason =
      e.body && e.body.error && (e.body.error.errors || [])[0] && e.body.error.errors[0].reason;
    const blob = JSON.stringify(e.body || '');
    if (e.status === 403 && (reason === 'commentsDisabled' || /disabled comments/i.test(blob))) {
      return { disabled: true, items: [], nextPageToken: null };
    }
    // commentThreads.list needs youtube.force-ssl — a readonly grant 403s here.
    if (
      e.status === 403 &&
      (reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' || /insufficient authentication scopes/i.test(blob))
    ) {
      return { needsAuth: true, items: [], nextPageToken: null };
    }
    throw e;
  }
  const items = (j.items || []).map((th) => {
    const c = ((th.snippet || {}).topLevelComment || {}).snippet || {};
    return {
      id: th.id,
      author: c.authorDisplayName || '',
      authorAvatar: c.authorProfileImageUrl || '',
      text: c.textDisplay || '',
      likeCount: Number(c.likeCount || 0),
      publishedAt: c.publishedAt || null,
      replyCount: Number((th.snippet || {}).totalReplyCount || 0),
    };
  });
  return { disabled: false, items, nextPageToken: j.nextPageToken || null };
}

// ---- rate (like / none) -------------------------------------
async function rate(videoId, rating, accessToken) {
  if (!accessToken) throw new Error('Not signed in to YouTube.');
  const url = new URL(`${API}/videos/rate`);
  url.searchParams.set('id', videoId);
  url.searchParams.set('rating', rating === 'like' ? 'like' : 'none');
  const res = await fetch(url.toString(), { method: 'POST', headers: auth(accessToken).headers });
  if (!res.ok && res.status !== 204) {
    const t = await res.text().catch(() => '');
    const err = new Error(`videos.rate HTTP ${res.status}${t ? ' ' + t.slice(0, 200) : ''}`);
    err.status = res.status;
    throw err;
  }
  return { ok: true, rating: rating === 'like' ? 'like' : 'none' };
}

// ---- unsubscribe --------------------------------------------
async function unsubscribe(channelId, accessToken) {
  if (!accessToken) throw new Error('Not signed in to YouTube.');
  const find = new URL(`${API}/subscriptions`);
  find.searchParams.set('part', 'id');
  find.searchParams.set('mine', 'true');
  find.searchParams.set('forChannelId', channelId);
  find.searchParams.set('maxResults', '1');
  const j = await getJson(find.toString(), auth(accessToken));
  const subId = ((j.items || [])[0] || {}).id;
  if (!subId) throw new Error('Not subscribed to that channel.');
  const del = new URL(`${API}/subscriptions`);
  del.searchParams.set('id', subId);
  const res = await fetch(del.toString(), { method: 'DELETE', headers: auth(accessToken).headers });
  if (!res.ok && res.status !== 204) {
    const t = await res.text().catch(() => '');
    const err = new Error(`subscriptions.delete HTTP ${res.status}${t ? ' ' + t.slice(0, 200) : ''}`);
    err.status = res.status;
    throw err;
  }
  return { ok: true, channelId };
}

// ---- search / trending (flat rows) -------------------------
async function search({ q, max = 30, accessToken }) {
  if (!accessToken) throw new Error('Not signed in to YouTube.');
  if (!q || !q.trim()) return { items: [], quotaUsed: 0 };
  const url = new URL(`${API}/search`);
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('type', 'video');
  url.searchParams.set('q', q.trim());
  url.searchParams.set('maxResults', String(Math.min(50, Math.max(1, max))));
  const j = await withBackoff(() => getJson(url.toString(), auth(accessToken)), {
    label: 'youtube/search',
  });
  const items = (j.items || [])
    .filter((it) => it.id && it.id.videoId)
    .map((it) => {
      const sn = it.snippet || {};
      return toRow({
        videoId: it.id.videoId,
        title: sn.title,
        channelId: sn.channelId,
        channelTitle: sn.channelTitle,
        publishedAt: sn.publishedAt,
        thumbnail: pickThumb(sn.thumbnails),
      });
    });
  return { items, quotaUsed: 100 };
}

async function trending({ max = 40, accessToken, regionCode = 'US' }) {
  if (!accessToken) throw new Error('Not signed in to YouTube.');
  const url = new URL(`${API}/videos`);
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('chart', 'mostPopular');
  url.searchParams.set('maxResults', String(Math.min(50, Math.max(1, max))));
  url.searchParams.set('regionCode', regionCode);
  const j = await withBackoff(() => getJson(url.toString(), auth(accessToken)), {
    label: 'youtube/trending',
  });
  const items = (j.items || []).map((it) => {
    const sn = it.snippet || {};
    return toRow({
      videoId: it.id,
      title: sn.title,
      channelId: sn.channelId,
      channelTitle: sn.channelTitle,
      publishedAt: sn.publishedAt,
      thumbnail: pickThumb(sn.thumbnails),
    });
  });
  return { items, quotaUsed: 1 };
}

module.exports = {
  fetchSubUploads,
  videoDetails,
  comments,
  rate,
  unsubscribe,
  search,
  trending,
  uploadsPlaylistId,
  iso8601ToSeconds,
};
