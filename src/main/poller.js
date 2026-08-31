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

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

// --- token helpers --------------------------------------------------------
async function validGoogleAccessToken() {
  const tok = store.get('tokens.google');
  if (!tok) return null;
  if (tok.accessToken && tok.expiresAt && Date.now() < tok.expiresAt - 60000) return tok.accessToken;
  const creds = store.get('credentials');
  const refreshed = await googleAuth.refreshAccessToken({
    clientId: creds.googleClientId,
    clientSecret: creds.googleClientSecret,
    refreshToken: tok.refreshToken,
  });
  const merged = { ...tok, ...refreshed };
  store.set('tokens.google', merged);
  send('auth:changed', publicAuthState());
  return merged.accessToken;
}

function publicAuthState() {
  const t = store.get('tokens.twitch');
  const g = store.get('tokens.google');
  return {
    twitch: t ? { login: t.login, displayName: t.displayName, userId: t.userId } : null,
    google: g ? { channelTitle: g.channelTitle } : null,
  };
}

// --- Twitch loop --------------------------------------------------------
async function pollTwitchOnce() {
  const tok = store.get('tokens.twitch');
  const clientId = store.get('credentials.twitchClientId');
  if (!tok || !clientId) return;
  try {
    if (tok.expiresAt && Date.now() > tok.expiresAt) {
      send('live:twitch', { error: 'token-expired', items: store.get('cache.twitchLive') || [], stale: true });
      return;
    }
    const items = await twitchLive.fetchFollowedLive(tok, clientId);
    store.set('cache.twitchLive', items);
    twitchBackoff = 1;
    send('live:twitch', { items, stale: false, at: Date.now() });
  } catch (e) {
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
async function ensureSubs(force = false) {
  const cache = store.get('cache.youtubeSubs');
  if (!force && youtubeLive.subsAreFresh(cache)) return cache;
  const accessToken = await validGoogleAccessToken();
  if (!accessToken) return cache || { fetchedAt: 0, items: [] };
  const fresh = await youtubeLive.fetchSubscriptions(accessToken);
  store.set('cache.youtubeSubs', fresh);
  send('youtube:subs', { count: fresh.items.length, fetchedAt: fresh.fetchedAt });
  return fresh;
}

async function pollYouTubeOnce() {
  const gTok = store.get('tokens.google');
  if (!gTok) return;
  const settings = getSettings();
  try {
    const subs = await ensureSubs(false);
    if (!subs || !subs.items.length) return;
    let accessToken = null;
    if (settings.youtubeSearchFallback) accessToken = await validGoogleAccessToken();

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
  if (which === 'twitch' || !which) {
    twitchBackoff = 1;
    await pollTwitchOnce();
    scheduleTwitch();
  }
  if (which === 'youtube' || !which) {
    youtubeBackoff = 1;
    await pollYouTubeOnce();
    scheduleYouTube();
  }
}

async function refreshSubscriptions() {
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
