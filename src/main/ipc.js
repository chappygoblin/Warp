// All ipcMain handlers. Kept in one place so the preload surface is easy to audit.

const { ipcMain, session, shell, app, BrowserWindow } = require('electron');
const log = require('./logger');
const { store, getSettings, setSettings } = require('./store');
const { DEFAULT_SETTINGS, PARTITIONS } = require('../shared/constants');
const twitchAuth = require('./auth/twitch');
const googleAuth = require('./auth/google');
const poller = require('./poller');

// Only these top-level store keys may be read/written from the renderer.
const READABLE = new Set(['settings', 'layout', 'cache', 'misc', 'windowBounds']);
const WRITABLE = new Set(['layout', 'misc']);

function register() {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    logDir: log.getLogDir(),
    twitchRedirectUri: require('../shared/constants').TWITCH_REDIRECT_URI,
  }));

  // --- store -----------------------------------------------------------
  ipcMain.handle('store:get', (_e, key) => {
    const top = String(key || '').split('.')[0];
    if (!READABLE.has(top)) throw new Error(`store:get blocked for "${key}"`);
    return store.get(key);
  });
  ipcMain.handle('store:set', (_e, key, value) => {
    const top = String(key || '').split('.')[0];
    if (!WRITABLE.has(top)) throw new Error(`store:set blocked for "${key}"`);
    store.set(key, value);
    return true;
  });

  // --- settings ------------------------------------------------------
  ipcMain.handle('settings:get', () => ({
    settings: getSettings(),
    credentials: store.get('credentials'),
    defaults: DEFAULT_SETTINGS,
  }));
  ipcMain.handle('settings:update', (_e, patch) => {
    const next = setSettings(patch || {});
    applyStartOnLogin(next.startOnLogin);
    return next;
  });
  ipcMain.handle('settings:setCredentials', (_e, creds) => {
    const cur = store.get('credentials');
    store.set('credentials', {
      twitchClientId: (creds.twitchClientId ?? cur.twitchClientId).trim(),
      googleClientId: (creds.googleClientId ?? cur.googleClientId).trim(),
      googleClientSecret: (creds.googleClientSecret ?? cur.googleClientSecret).trim(),
    });
    return store.get('credentials');
  });

  // --- auth --------------------------------------------------------
  ipcMain.handle('auth:state', () => poller.publicAuthState());

  ipcMain.handle('auth:twitch:login', async () => {
    const clientId = store.get('credentials.twitchClientId');
    const tok = await twitchAuth.authorize(clientId);
    store.set('tokens.twitch', tok);
    log.info('Twitch signed in as', tok.login);
    poller.forcePoll('twitch').catch(() => {});
    return poller.publicAuthState();
  });

  ipcMain.handle('auth:google:login', async () => {
    const creds = store.get('credentials');
    const tok = await googleAuth.authorize({
      clientId: creds.googleClientId,
      clientSecret: creds.googleClientSecret,
    });
    const prev = store.get('tokens.google') || {};
    store.set('tokens.google', { ...prev, ...tok });
    log.info('Google signed in:', tok.channelTitle || '(no channel)');
    poller.refreshSubscriptions().catch(() => {});
    return poller.publicAuthState();
  });

  ipcMain.handle('auth:signout', async (_e, which, clearPartition) => {
    if (which === 'twitch' || which === 'all') {
      store.set('tokens.twitch', null);
      store.set('cache.twitchLive', []);
      if (clearPartition) await clearSession(PARTITIONS.twitch);
    }
    if (which === 'google' || which === 'all') {
      store.set('tokens.google', null);
      store.set('cache.youtubeSubs', null);
      store.set('cache.youtubeLive', {});
      if (clearPartition) await clearSession(PARTITIONS.youtube);
    }
    return poller.publicAuthState();
  });

  // --- live ------------------------------------------------------
  ipcMain.handle('live:forcePoll', (_e, which) => poller.forcePoll(which));
  ipcMain.handle('live:refreshSubs', () => poller.refreshSubscriptions());
  ipcMain.handle('live:snapshot', () => ({
    twitch: store.get('cache.twitchLive') || [],
    youtubeSubs: store.get('cache.youtubeSubs') || { items: [], fetchedAt: 0 },
    youtubeLive: store.get('cache.youtubeLive') || {},
  }));

  // --- YouTube Videos tab --------------------------------------
  const needGoogle = () => {
    if (!store.get('tokens.google')) throw new Error('Connect Google first.');
  };

  ipcMain.handle('youtube:feed', () => {
    const feed = store.get('cache.youtubeFeed') || { fetchedAt: 0, channels: {} };
    const ttlMs = Math.max(1, getSettings().youtubeFeedTtlMin || 30) * 60 * 1000;
    return { ...feed, stale: !feed.fetchedAt || Date.now() - feed.fetchedAt > ttlMs };
  });
  ipcMain.handle('youtube:feedRefresh', () => {
    needGoogle();
    return poller.ensureFeed(true);
  });
  ipcMain.handle('youtube:search', (_e, q) => {
    needGoogle();
    return poller.searchVideos(String(q || '').slice(0, 200));
  });
  ipcMain.handle('youtube:trending', () => {
    needGoogle();
    return poller.trendingVideos();
  });
  ipcMain.handle('youtube:videoDetails', (_e, videoId) => {
    needGoogle();
    return poller.videoDetails(String(videoId || '').slice(0, 20));
  });
  ipcMain.handle('youtube:comments', (_e, videoId, pageToken) => {
    needGoogle();
    return poller.videoComments(String(videoId || '').slice(0, 20), pageToken || undefined);
  });
  ipcMain.handle('youtube:rate', (_e, videoId, rating) => {
    needGoogle();
    return poller.rateVideo(String(videoId || '').slice(0, 20), rating === 'like' ? 'like' : 'none');
  });
  ipcMain.handle('youtube:unsubscribe', (_e, channelId) => {
    needGoogle();
    return poller.unsubscribeChannel(String(channelId || '').slice(0, 40));
  });

  // Seen-video tracking (drives the "new" dots). Own store key, capped FIFO.
  const SEEN_CAP = 4000;
  ipcMain.handle('youtube:seen', () => store.get('youtubeSeen') || []);
  ipcMain.handle('youtube:seenAdd', (_e, ids) => {
    const add = (Array.isArray(ids) ? ids : [ids]).filter((x) => typeof x === 'string' && x);
    if (!add.length) return store.get('youtubeSeen') || [];
    const cur = store.get('youtubeSeen') || [];
    const set = new Set(cur);
    for (const id of add) set.add(id);
    let next = [...set];
    if (next.length > SEEN_CAP) next = next.slice(next.length - SEEN_CAP);
    store.set('youtubeSeen', next);
    return next;
  });

  // --- session -------------------------------------------------
  ipcMain.handle('session:clear', async (_e, which) => {
    if (which === 'twitch' || which === 'all') await clearSession(PARTITIONS.twitch);
    if (which === 'youtube' || which === 'all') await clearSession(PARTITIONS.youtube);
    return true;
  });

  // --- misc ------------------------------------------------------
  ipcMain.handle('app:openExternal', (_e, url) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
  });
  ipcMain.handle('app:factoryReset', async () => {
    store.clear();
    await clearSession(PARTITIONS.twitch);
    await clearSession(PARTITIONS.youtube);
    app.relaunch();
    app.exit(0);
  });
  ipcMain.handle('app:relaunch', () => {
    app.relaunch();
    app.exit(0);
  });
}

async function clearSession(partition) {
  try {
    const s = session.fromPartition(partition);
    await s.clearStorageData();
    await s.clearCache();
    log.info('Cleared session', partition);
  } catch (e) {
    log.warn('clearSession failed', partition, e.message);
  }
}

function applyStartOnLogin(enabled) {
  try {
    app.setLoginItemSettings({ openAtLogin: !!enabled });
  } catch (e) {
    log.warn('setLoginItemSettings failed:', e.message);
  }
}

module.exports = { register, clearSession, applyStartOnLogin };
