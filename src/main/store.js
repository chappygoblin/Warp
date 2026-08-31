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
      google: null, // { accessToken, refreshToken, expiresAt, channelTitle }
    },
    settings: { ...DEFAULT_SETTINGS },
    cache: {
      youtubeSubs: null, // { fetchedAt, items: [{ channelId, title, thumbnail }] }
      youtubeLive: {}, // { [channelId]: { live, videoId, title, checkedAt, stale, etag } }
      twitchLive: [], // last known followed-live array
    },
    layout: {
      tiles: [], // [{ id, platform, channel, title, muted }]
      zoomed: false,
      focusId: null,
      zoomSnapshot: null, // { tiles: [{ id, platform, channel, muted }], focusId }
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
