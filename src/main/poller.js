// Owns the two live-detection loops and pushes results to the renderer.

const log = require('./logger');
const { store, getSettings } = require('./store');
const twitchLive = require('./live/twitch');
const youtubeLive = require('./live/youtube');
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
    google: g ? { channelTitle: g.channelTitle } : null,
  };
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
};
