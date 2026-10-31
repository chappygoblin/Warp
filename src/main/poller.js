// Owns the two live-detection loops and pushes results to the renderer.

const log = require('./logger');
const { store, getSettings } = require('./store');
const twitchLive = require('./live/twitch');
const youtubeLive = require('./live/youtube');
const youtubeMedia = require('./media/youtube');
const googleAuth = require('./auth/google');

let mainWindow = null;
let twitchTimer = null;
let youtubeTimer = null;
let twitchBackoff = 1;
let youtubeBackoff = 1;

// In-flight coalescing: a manual trigger joins the running poll instead of
// starting a second parallel sweep.
let twitchInFlight = null;
let youtubeInFlight = null;
let subsInFlight = null;
let feedInFlight = null;

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

// --- token helpers --------------------------------------------------------
async function validGoogleAccessToken() {
  const tok = store.get('tokens.google');
  if (!tok) return null;
  if (tok.accessToken && tok.expiresAt && Date.now() < tok.expiresAt - 60000) return tok.accessToken;
  const creds = store.get('credentials');
  let refreshed;
  try {
    refreshed = await googleAuth.refreshAccessToken({
      clientId: creds.googleClientId,
      clientSecret: creds.googleClientSecret,
      refreshToken: tok.refreshToken,
    });
  } catch (e) {
    // Refresh token is dead / revoked / creds changed. Drop the session so the
    // UI shows "disconnected" and prompts a fresh sign-in instead of a zombie
    // "Connected" state that never works.
    log.warn('Google token refresh failed — clearing session:', e.status || e.message);
    store.set('tokens.google', null);
    send('auth:changed', publicAuthState());
    return null;
  }
  const merged = { ...tok, ...refreshed };
  store.set('tokens.google', merged);
  send('auth:changed', publicAuthState());
  return merged.accessToken;
}

function publicAuthState() {
  const t = store.get('tokens.twitch');
  const g = store.get('tokens.google');
  return {
    twitch: t
      ? {
          login: t.login,
          displayName: t.displayName,
          userId: t.userId,
          expired: !!(t.expiresAt !== undefined && t.expiresAt !== null && Date.now() > t.expiresAt),
        }
      : null,
    google: g ? { channelTitle: g.channelTitle, canWrite: googleCanWrite(g) } : null,
  };
}

// The stored grant allows Like / Unsubscribe only with a write scope.
function googleCanWrite(g) {
  const scopes = new Set(String((g && g.scope) || '').split(/\s+/));
  return (
    scopes.has('https://www.googleapis.com/auth/youtube.force-ssl') ||
    scopes.has('https://www.googleapis.com/auth/youtube')
  );
}

// --- Twitch loop --------------------------------------------------------
function pollTwitchOnce() {
  if (twitchInFlight) return twitchInFlight; // coalesce
  twitchInFlight = _pollTwitchOnce().finally(() => {
    twitchInFlight = null;
  });
  return twitchInFlight;
}

async function _pollTwitchOnce() {
  const tok = store.get('tokens.twitch');
  const clientId = store.get('credentials.twitchClientId');
  if (!tok || !clientId) return;
  try {
    if (tok.expiresAt !== undefined && tok.expiresAt !== null && Date.now() > tok.expiresAt) {
      send('live:twitch', { error: 'token-expired', items: store.get('cache.twitchLive') || [], stale: true });
      send('auth:changed', publicAuthState());
      return;
    }
    const items = await twitchLive.fetchFollowedLive(tok, clientId);
    store.set('cache.twitchLive', items);
    twitchBackoff = 1;
    send('live:twitch', { items, stale: false, at: Date.now() });
  } catch (e) {
    // 401 => token was revoked / invalidated. Mark it expired and ask for re-auth
    // rather than surfacing a generic error.
    if (e.status === 401) {
      log.warn('Twitch token rejected (401) — marking expired, re-auth needed');
      const tk = store.get('tokens.twitch');
      if (tk) store.set('tokens.twitch', { ...tk, expiresAt: 0 });
      send('live:twitch', {
        error: 'token-expired',
        items: store.get('cache.twitchLive') || [],
        stale: true,
      });
      send('auth:changed', publicAuthState());
      return;
    }
    twitchBackoff = Math.min(twitchBackoff * 2, 8);
    log.warn('Twitch poll failed:', e.status || e.message, '- backoff x' + twitchBackoff);
    send('live:twitch', {
      error: String(e.status || e.message),
      items: store.get('cache.twitchLive') || [],
      stale: true,
    });
  }
}

function scheduleTwitch() {
  clearTimeout(twitchTimer);
  const base = Math.max(30, getSettings().twitchPollSec) * 1000;
  twitchTimer = setTimeout(async () => {
    await pollTwitchOnce();
    scheduleTwitch();
  }, base * twitchBackoff);
}

// --- YouTube loop --------------------------------------------------------
function ensureSubs(force = false) {
  if (subsInFlight) return subsInFlight; // coalesce
  subsInFlight = _ensureSubs(force).finally(() => {
    subsInFlight = null;
  });
  return subsInFlight;
}

async function _ensureSubs(force) {
  const cache = store.get('cache.youtubeSubs');
  if (!force && youtubeLive.subsAreFresh(cache)) return cache;
  const accessToken = await validGoogleAccessToken();
  if (!accessToken) return cache || { fetchedAt: 0, items: [] };
  const fresh = await youtubeLive.fetchSubscriptions(accessToken);
  store.set('cache.youtubeSubs', fresh);
  send('youtube:subs', { count: fresh.items.length, fetchedAt: fresh.fetchedAt });
  return fresh;
}

function pollYouTubeOnce() {
  if (youtubeInFlight) return youtubeInFlight; // coalesce
  youtubeInFlight = _pollYouTubeOnce().finally(() => {
    youtubeInFlight = null;
  });
  return youtubeInFlight;
}

async function _pollYouTubeOnce() {
  const gTok = store.get('tokens.google');
  if (!gTok) return;
  const settings = getSettings();
  try {
    const subs = await ensureSubs(false);
    if (!store.get('tokens.google')) return; // refresh failed mid-way, session cleared
    if (!subs || !subs.items.length) return;
    let accessToken = null;
    if (settings.youtubeSearchFallback) {
      accessToken = await validGoogleAccessToken();
      if (!accessToken) return; // session gone; skip this sweep
    }

    const { map, live, quotaUsed } = await youtubeLive.sweepLive({
      channels: subs.items,
      exclude: new Set(settings.youtubeExclude || []),
      prev: store.get('cache.youtubeLive') || {},
      concurrency: settings.youtubeConcurrency,
      politeDelayMs: settings.youtubePoliteDelayMs,
      useSearch: settings.youtubeSearchFallback,
      accessToken,
    });
    store.set('cache.youtubeLive', map);
    youtubeBackoff = 1;
    send('live:youtube', {
      items: live,
      stale: live.some((x) => x.stale),
      at: Date.now(),
      quotaUsed,
    });
  } catch (e) {
    youtubeBackoff = Math.min(youtubeBackoff * 2, 8);
    log.warn('YouTube poll failed:', e.status || e.message, '- backoff x' + youtubeBackoff);
    const prev = store.get('cache.youtubeLive') || {};
    const subs = store.get('cache.youtubeSubs') || { items: [] };
    const byId = Object.fromEntries(subs.items.map((c) => [c.channelId, c]));
    const live = Object.values(prev)
      .filter((x) => x && x.live && byId[x.channelId])
      .map((x) => ({
        platform: 'youtube',
        channel: x.videoId,
        channelId: x.channelId,
        name: (byId[x.channelId] || {}).title || x.channelTitle,
        title: x.title || '',
        thumbnail: (byId[x.channelId] || {}).thumbnail || '',
        stale: true,
        url: x.videoId ? `https://www.youtube.com/watch?v=${x.videoId}` : '',
      }));
    send('live:youtube', { error: String(e.status || e.message), items: live, stale: true });
  }
}

// --- YouTube Videos browse feed --------------------------------------
function ensureFeed(force = false) {
  if (feedInFlight) return feedInFlight; // coalesce
  feedInFlight = _ensureFeed(force).finally(() => {
    feedInFlight = null;
  });
  return feedInFlight;
}

async function _ensureFeed(force) {
  const empty = { fetchedAt: 0, channels: {} };
  const cached = store.get('cache.youtubeFeed') || empty;
  const settings = getSettings();
  const ttlMs = Math.max(1, settings.youtubeFeedTtlMin || 30) * 60 * 1000;
  const hasData = cached.channels && Object.keys(cached.channels).length > 0;
  if (!force && cached.fetchedAt && Date.now() - cached.fetchedAt < ttlMs && hasData) {
    return cached;
  }
  const accessToken = await validGoogleAccessToken();
  if (!accessToken) return cached;
  const subs = await ensureSubs(false);
  if (!store.get('tokens.google')) return cached;
  if (!subs || !subs.items.length) return cached;

  const fresh = await youtubeMedia.fetchSubUploads({
    channels: subs.items,
    exclude: new Set(settings.youtubeExclude || []),
    perChannel: settings.youtubeFeedPerChannel,
    concurrency: settings.youtubeConcurrency,
    politeDelayMs: settings.youtubePoliteDelayMs,
    accessToken,
  });
  const out = { fetchedAt: fresh.fetchedAt, channels: fresh.channels };
  store.set('cache.youtubeFeed', out);
  return out;
}

async function requireGoogleToken() {
  const accessToken = await validGoogleAccessToken();
  if (!accessToken) throw new Error('Connect Google first.');
  return accessToken;
}
function requireGoogleWrite() {
  if (!googleCanWrite(store.get('tokens.google'))) {
    throw new Error('Re-authenticate with write access to do that.');
  }
}

async function searchVideos(q) {
  return youtubeMedia.search({ q, accessToken: await requireGoogleToken() });
}

async function trendingVideos() {
  return youtubeMedia.trending({ accessToken: await requireGoogleToken() });
}

async function videoDetails(videoId) {
  const accessToken = await requireGoogleToken();
  return youtubeMedia.videoDetails(videoId, accessToken, {
    withRating: googleCanWrite(store.get('tokens.google')),
  });
}

async function videoComments(videoId, pageToken) {
  return youtubeMedia.comments(videoId, await requireGoogleToken(), pageToken);
}

async function rateVideo(videoId, rating) {
  const accessToken = await requireGoogleToken();
  requireGoogleWrite();
  return youtubeMedia.rate(videoId, rating, accessToken);
}

async function unsubscribeChannel(channelId) {
  const accessToken = await requireGoogleToken();
  requireGoogleWrite();
  const r = await youtubeMedia.unsubscribe(channelId, accessToken);
  // Prune local caches so the UI updates without a full subs refresh.
  const subs = store.get('cache.youtubeSubs');
  if (subs && Array.isArray(subs.items)) {
    subs.items = subs.items.filter((c) => c.channelId !== channelId);
    store.set('cache.youtubeSubs', subs);
    send('youtube:subs', { count: subs.items.length, fetchedAt: subs.fetchedAt });
  }
  const feed = store.get('cache.youtubeFeed');
  if (feed && feed.channels && feed.channels[channelId]) {
    delete feed.channels[channelId];
    store.set('cache.youtubeFeed', feed);
  }
  return r;
}

function scheduleYouTube() {
  clearTimeout(youtubeTimer);
  const base = Math.max(60, getSettings().youtubeSweepSec) * 1000;
  youtubeTimer = setTimeout(async () => {
    await pollYouTubeOnce();
    scheduleYouTube();
  }, base * youtubeBackoff);
}

// --- public API --------------------------------------------------------
function start(win) {
  mainWindow = win;
  // kick off soon after launch, then on their own cadences
  setTimeout(() => pollTwitchOnce().finally(scheduleTwitch), 2500);
  setTimeout(() => pollYouTubeOnce().finally(scheduleYouTube), 5000);
}

function stop() {
  clearTimeout(twitchTimer);
  clearTimeout(youtubeTimer);
}

async function forcePoll(which) {
  const jobs = [];
  if (which === 'twitch' || !which) {
    if (!twitchInFlight) twitchBackoff = 1;
    jobs.push(pollTwitchOnce().then(scheduleTwitch));
  }
  if (which === 'youtube' || !which) {
    if (!youtubeInFlight) youtubeBackoff = 1;
    jobs.push(pollYouTubeOnce().then(scheduleYouTube));
  }
  await Promise.all(jobs);
}

async function refreshSubscriptions() {
  // Wait out any in-flight subs fetch, then force a real refresh.
  if (subsInFlight) {
    try {
      await subsInFlight;
    } catch (_) {}
  }
  const subs = await ensureSubs(true);
  await pollYouTubeOnce();
  return { count: subs.items.length, fetchedAt: subs.fetchedAt, items: subs.items };
}

module.exports = {
  start,
  stop,
  forcePoll,
  refreshSubscriptions,
  validGoogleAccessToken,
  publicAuthState,
  ensureSubs,
  ensureFeed,
  searchVideos,
  trendingVideos,
  videoDetails,
  videoComments,
  rateVideo,
  unsubscribeChannel,
};
