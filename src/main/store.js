// electron-store wrapper: schema defaults + typed helpers.

const Store = require('electron-store');
const { DEFAULT_SETTINGS } = require('../shared/constants');

const store = new Store({
  name: 'multistream',
  defaults: {
    credentials: {
      twitchClientId: '',
      googleClientId: '',
      googleClientSecret: '',
    },
    tokens: {
      twitch: null, // { accessToken, expiresAt, userId, login, displayName }
      google: null, // { accessToken, refreshToken, expiresAt, scope, channelTitle }
    },
    settings: { ...DEFAULT_SETTINGS },
    cache: {
      youtubeSubs: null, // { fetchedAt, items: [{ channelId, title, thumbnail }] }
      youtubeLive: {}, // { [channelId]: { live, videoId, title, checkedAt, stale, etag } }
      twitchLive: [], // last known followed-live array
      // YouTube Videos tab feed, grouped by channel:
      // { fetchedAt, channels: { [channelId]: { channelId, title, avatar, newestAt, videos:[{videoId,title,publishedAt,thumbnail}] } } }
      youtubeFeed: { fetchedAt: 0, channels: {} },
    },
    youtubeSeen: [], // videoIds the user has opened (FIFO, capped) — drives the "new" dots
    layout: {
      // Per content tab: { tiles:[{id,platform,channel,name,title,muted}],
      //   zoomed, focusId, zoomSnapshot, muteMemory }. The renderer owns this
      //   shape (src/renderer/state.js) and migrates the pre-tabs flat layout.
      activeTab: 'streamers',
      tabs: {},
    },
    windowBounds: { width: 1600, height: 900, x: undefined, y: undefined, maximized: false },
    misc: { pointsAckShown: false },
  },
});

function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(store.get('settings') || {}) };
}

function setSettings(patch) {
  const next = { ...getSettings(), ...(patch || {}) };
  store.set('settings', next);
  return next;
}

module.exports = { store, getSettings, setSettings };
